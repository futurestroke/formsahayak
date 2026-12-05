(function () {
  "use strict";

  var LARGE_BATCH_THRESHOLD = 25;
  var A4_WIDTH = 595.28;
  var A4_HEIGHT = 841.89;
  var A4_SMALL_MARGIN = 24;

  /**
   * Detect supported image format from MIME type or file extension.
   * @param {File} file
   * @returns {"jpeg" | "png" | "webp" | null}
   */
  function detectImageFormat(file) {
    if (!file) return null;
    var mime = (file.type || "").toLowerCase();
    if (mime === "image/jpeg" || mime === "image/jpg") return "jpeg";
    if (mime === "image/png") return "png";
    if (mime === "image/webp") return "webp";

    var name = (file.name || "").toLowerCase();
    if (/\.(jpe?g)$/.test(name)) return "jpeg";
    if (/\.png$/.test(name)) return "png";
    if (/\.webp$/.test(name)) return "webp";
    return null;
  }

  /**
   * Format byte sizes using shared helper when available.
   * @param {number} bytes
   * @returns {string}
   */
  function formatSize(bytes) {
    if (window.DocPrepUI && typeof window.DocPrepUI.formatFileSize === "function") {
      return window.DocPrepUI.formatFileSize(bytes);
    }
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  /**
   * Yield one macrotask so UI updates paint during large batch processing.
   * @returns {Promise<void>}
   */
  function yieldToUi() {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, 0);
    });
  }

  /**
   * Decode an image file onto a temporary canvas and export encoded bytes.
   * Used for WEBP images and as a fallback for non-standard JPG/PNG streams.
   * @param {File} file
   * @param {"image/jpeg" | "image/png"} targetMime
   * @returns {Promise<ArrayBuffer>}
   */
  function rasterizeImageFile(file, targetMime) {
    return new Promise(function (resolve, reject) {
      var tempUrl = URL.createObjectURL(file);
      var img = new Image();

      img.onload = function () {
        var canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        var ctx = canvas.getContext("2d");

        if (!ctx || !canvas.width || !canvas.height) {
          URL.revokeObjectURL(tempUrl);
          reject(new Error("Could not decode image dimensions for " + file.name));
          return;
        }

        if (targetMime === "image/jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(tempUrl);

        canvas.toBlob(
          function (blob) {
            canvas.width = 0;
            canvas.height = 0;
            if (!blob) {
              reject(new Error("Failed to encode image " + file.name));
              return;
            }
            blob.arrayBuffer().then(resolve, reject);
          },
          targetMime,
          targetMime === "image/jpeg" ? 0.92 : undefined
        );
      };

      img.onerror = function () {
        URL.revokeObjectURL(tempUrl);
        reject(new Error("Could not read image file " + file.name));
      };

      img.src = tempUrl;
    });
  }

  /**
   * Embed a single image item into a pdf-lib PDFDocument.
   * @param {import("pdf-lib").PDFDocument} pdfDoc
   * @param {{ file: File, format: string }} item
   */
  async function embedImageItem(pdfDoc, item) {
    if (item.format === "jpeg") {
      try {
        var jpgBytes = await item.file.arrayBuffer();
        return await pdfDoc.embedJpg(jpgBytes);
      } catch (_err) {
        var fallbackJpg = await rasterizeImageFile(item.file, "image/jpeg");
        return await pdfDoc.embedJpg(fallbackJpg);
      }
    }

    if (item.format === "png") {
      try {
        var pngBytes = await item.file.arrayBuffer();
        return await pdfDoc.embedPng(pngBytes);
      } catch (_err) {
        var fallbackPng = await rasterizeImageFile(item.file, "image/png");
        return await pdfDoc.embedPng(fallbackPng);
      }
    }

    // WEBP is decoded in browser memory and encoded to compact JPEG on white paper background.
    var convertedBytes = await rasterizeImageFile(item.file, "image/jpeg");
    return await pdfDoc.embedJpg(convertedBytes);
  }

  /**
   * Compute PDF page dimensions and centered image draw box.
   * @param {number} imgWidth
   * @param {number} imgHeight
   * @param {"a4" | "fit"} pageSize
   * @param {"none" | "small"} marginMode
   */
  function computePageLayout(imgWidth, imgHeight, pageSize, marginMode) {
    if (pageSize === "fit") {
      var fitMargin =
        marginMode === "small"
          ? Math.max(16, Math.round(Math.min(imgWidth, imgHeight) * 0.04))
          : 0;
      return {
        pageWidth: imgWidth + fitMargin * 2,
        pageHeight: imgHeight + fitMargin * 2,
        x: fitMargin,
        y: fitMargin,
        width: imgWidth,
        height: imgHeight
      };
    }

    var a4Margin = marginMode === "small" ? A4_SMALL_MARGIN : 0;
    var availWidth = A4_WIDTH - a4Margin * 2;
    var availHeight = A4_HEIGHT - a4Margin * 2;
    var scale = Math.min(availWidth / imgWidth, availHeight / imgHeight);
    var drawWidth = imgWidth * scale;
    var drawHeight = imgHeight * scale;

    return {
      pageWidth: A4_WIDTH,
      pageHeight: A4_HEIGHT,
      x: (A4_WIDTH - drawWidth) / 2,
      y: (A4_HEIGHT - drawHeight) / 2,
      width: drawWidth,
      height: drawHeight
    };
  }

  function initImageToPdf() {
    var dropzone = document.querySelector("[data-pdf-dropzone]");
    var fileInput = document.querySelector("[data-file-input]");
    var statusBanner = document.querySelector("[data-status-banner]");
    var queueSection = document.querySelector("[data-image-queue]");
    var queueCountEl = document.querySelector("[data-queue-count]");
    var imageListEl = document.querySelector("[data-image-list]");
    var clearQueueBtn = document.querySelector("[data-clear-queue]");
    var generateBtn = document.querySelector("[data-generate-pdf]");
    var batchMetaEl = document.querySelector("[data-batch-meta]");

    if (
      !dropzone ||
      !fileInput ||
      !statusBanner ||
      !queueSection ||
      !queueCountEl ||
      !imageListEl ||
      !clearQueueBtn ||
      !generateBtn ||
      !batchMetaEl
    ) {
      return;
    }

    var items = [];
    var nextId = 1;
    var isGenerating = false;

    function setStatus(type, message) {
      statusBanner.className = "status-banner status-banner--" + type;
      statusBanner.textContent = message;
      statusBanner.hidden = false;
    }

    function clearStatus() {
      statusBanner.hidden = true;
      statusBanner.textContent = "";
    }

    function getSelectedOption(name, fallback) {
      var checked = document.querySelector("input[name='" + name + "']:checked");
      return checked ? checked.value : fallback;
    }

    function setControlsDisabled(disabled) {
      generateBtn.disabled = disabled;
      clearQueueBtn.disabled = disabled;
      fileInput.disabled = disabled;
      var optionInputs = document.querySelectorAll(
        "input[name='page-size'], input[name='page-margin']"
      );
      optionInputs.forEach(function (input) {
        input.disabled = disabled;
      });
      var itemButtons = imageListEl.querySelectorAll("button");
      itemButtons.forEach(function (btn) {
        btn.disabled = disabled;
      });
    }

    function formatItemMeta(item) {
      var parts = [formatSize(item.size), item.format.toUpperCase()];
      if (item.width && item.height) {
        parts.push(item.width + " × " + item.height + " px");
      }
      return parts.join(" • ");
    }

    function updateSummary() {
      var count = items.length;
      queueSection.hidden = count === 0;
      queueCountEl.textContent = "Selected images (" + count + ")";

      if (count === 0) {
        batchMetaEl.textContent = "Add images above to get started.";
        return;
      }

      var totalBytes = items.reduce(function (sum, item) {
        return sum + item.size;
      }, 0);
      batchMetaEl.textContent =
        count +
        (count === 1 ? " page ready" : " pages ready") +
        " • Total source size: " +
        formatSize(totalBytes);
    }

    function loadThumbnailDimensions(item, metaEl) {
      var probe = new Image();
      probe.onload = function () {
        item.width = probe.naturalWidth || probe.width;
        item.height = probe.naturalHeight || probe.height;
        if (metaEl && metaEl.isConnected) {
          metaEl.textContent = formatItemMeta(item);
        }
      };
      probe.src = item.thumbUrl;
    }

    function renderQueue(focusTarget) {
      imageListEl.innerHTML = "";

      items.forEach(function (item, index) {
        var li = document.createElement("li");
        li.className = "image-queue-item";

        var thumbWrap = document.createElement("div");
        thumbWrap.className = "image-thumb-wrap";

        var img = document.createElement("img");
        img.className = "image-thumb";
        img.src = item.thumbUrl;
        img.alt = "Preview of " + item.name;
        img.loading = "lazy";
        img.decoding = "async";

        var badge = document.createElement("span");
        badge.className = "image-order-badge";
        badge.textContent = String(index + 1);

        thumbWrap.appendChild(img);
        thumbWrap.appendChild(badge);

        var info = document.createElement("div");
        info.className = "image-item-info";

        var nameEl = document.createElement("p");
        nameEl.className = "image-item-name";
        nameEl.textContent = item.name;

        var metaEl = document.createElement("p");
        metaEl.className = "image-item-meta";
        metaEl.textContent = formatItemMeta(item);

        info.appendChild(nameEl);
        info.appendChild(metaEl);

        if (!item.width || !item.height) {
          loadThumbnailDimensions(item, metaEl);
        }

        var actions = document.createElement("div");
        actions.className = "image-item-actions";

        var upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "btn btn-secondary btn-icon";
        upBtn.textContent = "↑";
        upBtn.setAttribute("aria-label", "Move " + item.name + " up");
        upBtn.title = "Move up";
        upBtn.disabled = index === 0 || isGenerating;
        upBtn.addEventListener("click", function () {
          moveItem(index, -1, "up");
        });

        var downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.className = "btn btn-secondary btn-icon";
        downBtn.textContent = "↓";
        downBtn.setAttribute("aria-label", "Move " + item.name + " down");
        downBtn.title = "Move down";
        downBtn.disabled = index === items.length - 1 || isGenerating;
        downBtn.addEventListener("click", function () {
          moveItem(index, 1, "down");
        });

        var removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-danger-ghost btn-icon";
        removeBtn.textContent = "Remove";
        removeBtn.setAttribute("aria-label", "Remove " + item.name);
        removeBtn.disabled = isGenerating;
        removeBtn.addEventListener("click", function () {
          removeItem(index);
        });

        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        actions.appendChild(removeBtn);

        li.appendChild(thumbWrap);
        li.appendChild(info);
        li.appendChild(actions);
        imageListEl.appendChild(li);

        if (focusTarget && focusTarget.index === index) {
          if (focusTarget.action === "up" && !upBtn.disabled) {
            upBtn.focus();
          } else if (focusTarget.action === "down" && !downBtn.disabled) {
            downBtn.focus();
          } else if (focusTarget.action === "up" && !downBtn.disabled) {
            downBtn.focus();
          } else if (focusTarget.action === "down" && !upBtn.disabled) {
            upBtn.focus();
          }
        }
      });

      updateSummary();
    }

    function moveItem(index, delta, action) {
      if (isGenerating) return;
      var targetIndex = index + delta;
      if (targetIndex < 0 || targetIndex >= items.length) return;
      var temp = items[index];
      items[index] = items[targetIndex];
      items[targetIndex] = temp;
      renderQueue({ index: targetIndex, action: action });
    }

    function removeItem(index) {
      if (isGenerating || index < 0 || index >= items.length) return;
      var removed = items.splice(index, 1)[0];
      if (removed && removed.thumbUrl) {
        URL.revokeObjectURL(removed.thumbUrl);
      }
      renderQueue();
      if (items.length === 0) {
        clearStatus();
      } else {
        setStatus("info", "Removed \"" + removed.name + "\". " + items.length + " image(s) remaining.");
      }
    }

    function clearAllItems(silent) {
      items.forEach(function (item) {
        if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
      });
      items = [];
      fileInput.value = "";
      renderQueue();
      if (!silent) {
        setStatus("info", "Cleared all selected images from memory.");
      }
    }

    function addFiles(fileList) {
      if (isGenerating) {
        setStatus("warning", "Please wait until the current PDF generation finishes.");
        return;
      }

      var incoming = Array.prototype.slice.call(fileList || []);
      if (!incoming.length) return;

      var addedCount = 0;
      var rejected = [];

      incoming.forEach(function (file) {
        var format = detectImageFormat(file);
        if (!format) {
          rejected.push(file.name || "Unnamed file");
          return;
        }

        items.push({
          id: nextId++,
          file: file,
          name: file.name || "image-" + nextId + "." + format,
          size: file.size || 0,
          format: format,
          width: 0,
          height: 0,
          thumbUrl: URL.createObjectURL(file)
        });
        addedCount += 1;
      });

      fileInput.value = "";
      renderQueue();

      if (rejected.length > 0) {
        var previewNames = rejected.slice(0, 3).join(", ");
        var extra = rejected.length > 3 ? " and " + (rejected.length - 3) + " more" : "";
        var prefix = addedCount > 0 ? "Added " + addedCount + " image(s). " : "";
        setStatus(
          "warning",
          prefix +
            "Skipped " +
            rejected.length +
            " unsupported file(s) (" +
            previewNames +
            extra +
            "). Only JPG, PNG, and WEBP images are supported."
        );
        return;
      }

      if (items.length >= LARGE_BATCH_THRESHOLD) {
        setStatus(
          "info",
          "Added " +
            addedCount +
            " image(s) (" +
            items.length +
            " total). Large batches are processed sequentially in browser memory to keep things smooth."
        );
      } else if (addedCount > 0) {
        setStatus(
          "success",
          "Added " + addedCount + (addedCount === 1 ? " image." : " images.") + " Reorder pages below or generate your PDF."
        );
      }
    }

    async function handleGeneratePdf() {
      if (isGenerating) return;

      if (items.length === 0) {
        setStatus(
          "warning",
          "No images selected. Drop or choose at least one JPG, PNG, or WEBP image first."
        );
        return;
      }

      if (!window.PDFLib || typeof window.PDFLib.PDFDocument !== "function") {
        setStatus(
          "error",
          "The PDF library failed to load. Please refresh this page and try again."
        );
        return;
      }

      var pageSize = getSelectedOption("page-size", "a4");
      var marginMode = getSelectedOption("page-margin", "none");

      isGenerating = true;
      setControlsDisabled(true);
      generateBtn.textContent = "Generating PDF...";
      setStatus("info", "Creating PDF in browser memory...");

      var downloadUrl = "";
      try {
        var pdfDoc = await window.PDFLib.PDFDocument.create();

        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          setStatus(
            "info",
            "Processing image " + (i + 1) + " of " + items.length + " (" + item.name + ")..."
          );
          await yieldToUi();

          var embedded = await embedImageItem(pdfDoc, item);
          var layout = computePageLayout(
            embedded.width,
            embedded.height,
            pageSize,
            marginMode
          );

          var page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
          page.drawImage(embedded, {
            x: layout.x,
            y: layout.y,
            width: layout.width,
            height: layout.height
          });
        }

        setStatus("info", "Finalizing PDF download...");
        await yieldToUi();

        var pdfBytes = await pdfDoc.save();
        var pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
        downloadUrl = URL.createObjectURL(pdfBlob);

        var link = document.createElement("a");
        link.href = downloadUrl;
        link.download = "images-to-pdf.pdf";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setStatus(
          "success",
          "Generated PDF with " +
            items.length +
            (items.length === 1 ? " page" : " pages") +
            " (" +
            formatSize(pdfBlob.size) +
            "). Your download has started."
        );
      } catch (err) {
        setStatus(
          "error",
          "Unable to generate PDF: " +
            (err && err.message ? err.message : "An unexpected error occurred while reading an image.")
        );
      } finally {
        if (downloadUrl) {
          window.setTimeout(function () {
            URL.revokeObjectURL(downloadUrl);
          }, 10000);
        }
        isGenerating = false;
        generateBtn.textContent = "Generate & Download PDF";
        setControlsDisabled(false);
        renderQueue();
      }
    }

    ["dragenter", "dragover"].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        event.preventDefault();
        if (!isGenerating) {
          dropzone.classList.add("is-dragover");
        }
      });
    });

    ["dragleave", "drop"].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        event.preventDefault();
        dropzone.classList.remove("is-dragover");
      });
    });

    dropzone.addEventListener("drop", function (event) {
      if (event.dataTransfer && event.dataTransfer.files) {
        addFiles(event.dataTransfer.files);
      }
    });

    fileInput.addEventListener("change", function () {
      addFiles(fileInput.files);
    });

    clearQueueBtn.addEventListener("click", function () {
      if (!isGenerating) {
        clearAllItems(false);
      }
    });

    generateBtn.addEventListener("click", handleGeneratePdf);

    window.addEventListener("pagehide", function () {
      clearAllItems(true);
    });
  }

  document.addEventListener("DOMContentLoaded", initImageToPdf);
})();

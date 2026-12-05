(function () {
  "use strict";

  var PRESETS = {
    passport: {
      label: "Passport Photo",
      width: 413,
      height: 531,
      targetKB: 50,
      fitMode: "cover",
      aspectLock: false
    },
    signature: {
      label: "Signature",
      width: 300,
      height: 120,
      targetKB: 20,
      fitMode: "contain",
      aspectLock: false
    },
    "under-50kb": {
      label: "Under 50 KB",
      width: null,
      height: null,
      maxAutoWidth: 800,
      targetKB: 50,
      fitMode: "contain",
      aspectLock: true
    },
    "under-20kb": {
      label: "Under 20 KB",
      width: null,
      height: null,
      maxAutoWidth: 600,
      targetKB: 20,
      fitMode: "contain",
      aspectLock: true
    }
  };

  function formatKB(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "0.0 KB";
    return (bytes / 1024).toFixed(1) + " KB";
  }

  function buildOutputFilename(originalName) {
    var base = (originalName || "photo").replace(/\.[^.]+$/, "");
    base = base.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    return (base || "resized-photo") + "-docprep.jpg";
  }

  function initPhotoResizer() {
    var dropzone = document.querySelector("[data-resizer-dropzone]");
    var fileInput = document.querySelector("[data-file-input]");
    var statusBanner = document.querySelector("[data-status-banner]");
    var presetBtns = Array.prototype.slice.call(
      document.querySelectorAll("[data-preset]")
    );
    var form = document.querySelector("[data-resizer-form]");
    var widthInput = document.querySelector("[data-width-input]");
    var heightInput = document.querySelector("[data-height-input]");
    var targetKbInput = document.querySelector("[data-target-kb-input]");
    var fitModeSelect = document.querySelector("[data-fit-mode-select]");
    var aspectLockInput = document.querySelector("[data-aspect-lock]");
    var applyBtn = document.querySelector("[data-apply-btn]");

    var previewCompare = document.querySelector("[data-preview-compare]");
    var beforeFormatEl = document.querySelector("[data-before-format]");
    var beforeImg = document.querySelector("[data-before-img]");
    var beforeKbEl = document.querySelector("[data-before-kb]");
    var beforeDimsEl = document.querySelector("[data-before-dims]");

    var afterBadgeEl = document.querySelector("[data-after-badge]");
    var afterImg = document.querySelector("[data-after-img]");
    var afterKbEl = document.querySelector("[data-after-kb]");
    var afterDimsEl = document.querySelector("[data-after-dims]");
    var afterQualityEl = document.querySelector("[data-after-quality]");

    var downloadActions = document.querySelector("[data-download-actions]");
    var downloadBtn = document.querySelector("[data-download-btn]");
    var resetBtn = document.querySelector("[data-reset-btn]");

    if (
      !dropzone ||
      !fileInput ||
      !statusBanner ||
      !form ||
      !widthInput ||
      !heightInput ||
      !targetKbInput ||
      !fitModeSelect ||
      !aspectLockInput ||
      !applyBtn ||
      !previewCompare ||
      !downloadActions ||
      !downloadBtn ||
      !resetBtn
    ) {
      return;
    }

    var state = {
      sourceFile: null,
      sourceImg: null,
      sourceUrl: "",
      outputBlob: null,
      outputUrl: "",
      activePresetKey: null,
      latestRunId: 0,
      debounceTimer: null
    };

    function setStatus(type, message) {
      statusBanner.className = "status-banner status-banner--" + type;
      statusBanner.textContent = message;
      statusBanner.hidden = false;
    }

    function clearStatus() {
      statusBanner.hidden = true;
      statusBanner.textContent = "";
    }

    function revokeSourceUrl() {
      if (state.sourceUrl) {
        URL.revokeObjectURL(state.sourceUrl);
        state.sourceUrl = "";
      }
    }

    function revokeOutputUrl() {
      if (state.outputUrl) {
        URL.revokeObjectURL(state.outputUrl);
        state.outputUrl = "";
      }
    }

    function setActivePresetButton(key) {
      state.activePresetKey = key;
      presetBtns.forEach(function (btn) {
        var isMatch = btn.getAttribute("data-preset") === key;
        btn.classList.toggle("is-active", isMatch);
        btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
      });
    }

    function populateDimensionsFromSource(preset) {
      if (!state.sourceImg) return;
      var srcW = state.sourceImg.naturalWidth || state.sourceImg.width;
      var srcH = state.sourceImg.naturalHeight || state.sourceImg.height;

      if (preset && preset.width && preset.height) {
        widthInput.value = String(preset.width);
        heightInput.value = String(preset.height);
        return;
      }

      var maxW = preset && preset.maxAutoWidth ? preset.maxAutoWidth : null;
      if (maxW && srcW > maxW) {
        var scaledH = Math.max(16, Math.round((maxW * srcH) / srcW));
        widthInput.value = String(maxW);
        heightInput.value = String(scaledH);
      } else {
        widthInput.value = String(srcW);
        heightInput.value = String(srcH);
      }
    }

    function applyPreset(key, shouldProcess) {
      var preset = PRESETS[key];
      if (!preset) return;

      setActivePresetButton(key);
      targetKbInput.value = String(preset.targetKB);
      fitModeSelect.value = preset.fitMode;
      aspectLockInput.checked = preset.aspectLock;

      if (state.sourceImg) {
        populateDimensionsFromSource(preset);
        if (shouldProcess) {
          processImage();
        }
      } else if (preset.width && preset.height) {
        widthInput.value = String(preset.width);
        heightInput.value = String(preset.height);
      } else {
        widthInput.value = "";
        heightInput.value = "";
      }
    }

    function readValidatedSettings() {
      if (!state.sourceImg) return null;
      var srcW = state.sourceImg.naturalWidth || state.sourceImg.width;
      var srcH = state.sourceImg.naturalHeight || state.sourceImg.height;

      var rawW = parseInt(widthInput.value, 10);
      var rawH = parseInt(heightInput.value, 10);
      var width = Number.isFinite(rawW) && rawW > 0 ? rawW : srcW;
      var height = Number.isFinite(rawH) && rawH > 0 ? rawH : srcH;

      if (width < 16 || width > 8000 || height < 16 || height > 8000) {
        setStatus("warning", "Width and height must each be between 16 px and 8000 px.");
        return null;
      }

      var rawKb = parseFloat(targetKbInput.value);
      var targetKB = null;
      if (targetKbInput.value.trim() !== "") {
        if (!Number.isFinite(rawKb) || rawKb < 5 || rawKb > 10240) {
          setStatus("warning", "Target size must be between 5 KB and 10240 KB (or left blank).");
          return null;
        }
        targetKB = rawKb;
      }

      return {
        targetWidth: width,
        targetHeight: height,
        targetKB: targetKB,
        fitMode: fitModeSelect.value || "cover"
      };
    }

    async function processImage() {
      if (!state.sourceImg || !window.KBCompressor) return;

      var settings = readValidatedSettings();
      if (!settings) return;

      var runId = ++state.latestRunId;
      applyBtn.disabled = true;
      downloadBtn.disabled = true;
      afterBadgeEl.textContent = "Processing...";
      setStatus("info", "Resizing and optimizing JPG in browser memory...");

      try {
        var result = await window.KBCompressor.compressToTargetKB(
          state.sourceImg,
          settings
        );

        if (runId !== state.latestRunId) return;

        revokeOutputUrl();
        state.outputBlob = result.blob;
        state.outputUrl = URL.createObjectURL(result.blob);

        afterImg.src = state.outputUrl;
        afterKbEl.textContent = "Size: " + formatKB(result.sizeBytes);
        afterDimsEl.textContent =
          "Dimensions: " + result.width + " × " + result.height + " px";
        afterQualityEl.textContent =
          "Quality: " + Math.round(result.quality * 100) + "%";

        var savedPct = Math.round(
          ((state.sourceFile.size - result.sizeBytes) / state.sourceFile.size) * 100
        );
        var savedText = savedPct > 0 ? " (" + savedPct + "% smaller)" : "";

        if (settings.targetKB && !result.hitTarget) {
          afterBadgeEl.textContent = "Closest Fit";
          afterBadgeEl.className = "badge badge--soon";
          setStatus(
            "warning",
            "Could not get under " +
              settings.targetKB +
              " KB without losing readability. Closest JPG is " +
              formatKB(result.sizeBytes) +
              "."
          );
        } else if (result.scaledDown) {
          afterBadgeEl.textContent = "Target Met";
          afterBadgeEl.className = "badge badge--ready";
          setStatus(
            "info",
            "Output ready: " +
              formatKB(result.sizeBytes) +
              savedText +
              ". Dimensions were scaled to " +
              result.width +
              " × " +
              result.height +
              " px to stay under " +
              settings.targetKB +
              " KB."
          );
        } else {
          afterBadgeEl.textContent = settings.targetKB ? "Under Limit" : "Ready";
          afterBadgeEl.className = "badge badge--ready";
          setStatus(
            "success",
            "Preview updated: " +
              formatKB(result.sizeBytes) +
              " at " +
              result.width +
              " × " +
              result.height +
              " px" +
              savedText +
              "."
          );
        }

        previewCompare.hidden = false;
        downloadActions.hidden = false;
      } catch (err) {
        if (runId !== state.latestRunId) return;
        setStatus(
          "error",
          "Could not process image: " +
            (err && err.message ? err.message : "Unexpected canvas error.")
        );
      } finally {
        if (runId === state.latestRunId) {
          applyBtn.disabled = false;
          downloadBtn.disabled = !state.outputBlob;
        }
      }
    }

    function scheduleAutoPreview() {
      if (!state.sourceImg) return;
      if (state.debounceTimer) {
        window.clearTimeout(state.debounceTimer);
      }
      state.debounceTimer = window.setTimeout(function () {
        processImage();
      }, 280);
    }

    async function handleFileSelection(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      fileInput.value = "";
      if (!files.length) return;

      var file = files[0];
      if (
        !window.KBCompressor ||
        !window.KBCompressor.isSupportedImageFile(file)
      ) {
        setStatus(
          "warning",
          "Unsupported file \"" +
            (file.name || "file") +
            "\". Please select a JPG, PNG, or WEBP image."
        );
        return;
      }

      setStatus("info", "Loading image into browser memory...");

      try {
        var img = await window.KBCompressor.loadImageFromFile(file);

        revokeSourceUrl();
        revokeOutputUrl();
        state.sourceFile = file;
        state.sourceImg = img;
        state.sourceUrl = URL.createObjectURL(file);
        state.outputBlob = null;

        var srcW = img.naturalWidth || img.width;
        var srcH = img.naturalHeight || img.height;
        var ext = (file.type || file.name.split(".").pop() || "Image")
          .replace("image/", "")
          .toUpperCase();

        beforeImg.src = state.sourceUrl;
        beforeFormatEl.textContent = ext;
        beforeKbEl.textContent = "Size: " + formatKB(file.size);
        beforeDimsEl.textContent = "Dimensions: " + srcW + " × " + srcH + " px";

        if (state.activePresetKey && PRESETS[state.activePresetKey]) {
          populateDimensionsFromSource(PRESETS[state.activePresetKey]);
        } else if (!widthInput.value && !heightInput.value) {
          widthInput.value = String(srcW);
          heightInput.value = String(srcH);
        }

        applyBtn.disabled = false;
        await processImage();
      } catch (err) {
        setStatus(
          "error",
          err && err.message ? err.message : "Failed to load selected image."
        );
      }
    }

    function resetAll(silent) {
      if (state.debounceTimer) {
        window.clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      state.latestRunId += 1;
      revokeSourceUrl();
      revokeOutputUrl();
      state.sourceFile = null;
      state.sourceImg = null;
      state.outputBlob = null;

      fileInput.value = "";
      beforeImg.removeAttribute("src");
      afterImg.removeAttribute("src");
      previewCompare.hidden = true;
      downloadActions.hidden = true;
      applyBtn.disabled = true;

      if (!silent) {
        clearStatus();
      }
    }

    // Events
    presetBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyPreset(btn.getAttribute("data-preset"), true);
      });
    });

    widthInput.addEventListener("input", function () {
      setActivePresetButton(null);
      if (aspectLockInput.checked && state.sourceImg) {
        var w = parseInt(widthInput.value, 10);
        if (Number.isFinite(w) && w > 0) {
          var srcW = state.sourceImg.naturalWidth || state.sourceImg.width;
          var srcH = state.sourceImg.naturalHeight || state.sourceImg.height;
          heightInput.value = String(Math.max(16, Math.round((w * srcH) / srcW)));
        }
      }
      scheduleAutoPreview();
    });

    heightInput.addEventListener("input", function () {
      setActivePresetButton(null);
      if (aspectLockInput.checked && state.sourceImg) {
        var h = parseInt(heightInput.value, 10);
        if (Number.isFinite(h) && h > 0) {
          var srcW = state.sourceImg.naturalWidth || state.sourceImg.width;
          var srcH = state.sourceImg.naturalHeight || state.sourceImg.height;
          widthInput.value = String(Math.max(16, Math.round((h * srcW) / srcH)));
        }
      }
      scheduleAutoPreview();
    });

    targetKbInput.addEventListener("input", function () {
      setActivePresetButton(null);
      scheduleAutoPreview();
    });

    fitModeSelect.addEventListener("change", function () {
      setActivePresetButton(null);
      if (state.sourceImg) processImage();
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!state.sourceImg) {
        setStatus("warning", "Please select or drop a JPG, PNG, or WEBP image first.");
        return;
      }
      processImage();
    });

    ["dragenter", "dragover"].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        event.preventDefault();
        dropzone.classList.add("is-dragover");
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
        handleFileSelection(event.dataTransfer.files);
      }
    });

    fileInput.addEventListener("change", function () {
      handleFileSelection(fileInput.files);
    });

    downloadBtn.addEventListener("click", function () {
      if (!state.outputBlob) {
        setStatus("warning", "Please upload and process an image first.");
        return;
      }
      var dlUrl = URL.createObjectURL(state.outputBlob);
      var link = document.createElement("a");
      link.href = dlUrl;
      link.download = buildOutputFilename(
        state.sourceFile ? state.sourceFile.name : "photo"
      );
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () {
        URL.revokeObjectURL(dlUrl);
      }, 10000);
    });

    resetBtn.addEventListener("click", function () {
      resetAll(false);
    });

    window.addEventListener("pagehide", function () {
      resetAll(true);
    });

    // Apply initial preset from URL query (?preset=passport / under-50kb / etc.)
    var params = new URLSearchParams(window.location.search);
    var initialPreset = params.get("preset");
    if (initialPreset && PRESETS[initialPreset]) {
      applyPreset(initialPreset, false);
    }
  }

  document.addEventListener("DOMContentLoaded", initPhotoResizer);
})();

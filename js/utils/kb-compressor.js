(function (global) {
  "use strict";

  /**
   * Detect whether a File is a supported raster image (JPG, PNG, WEBP).
   * @param {File} file
   * @returns {boolean}
   */
  function isSupportedImageFile(file) {
    if (!file) return false;
    var mime = (file.type || "").toLowerCase();
    if (
      mime === "image/jpeg" ||
      mime === "image/jpg" ||
      mime === "image/png" ||
      mime === "image/webp"
    ) {
      return true;
    }
    var name = (file.name || "").toLowerCase();
    return /\.(jpe?g|png|webp)$/.test(name);
  }

  /**
   * Load an image file into an HTMLImageElement in browser memory.
   * Immediately revokes the temporary object URL after decode.
   * @param {File} file
   * @returns {Promise<HTMLImageElement>}
   */
  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error("No image file provided."));
        return;
      }
      var tempUrl = URL.createObjectURL(file);
      var img = new Image();

      img.onload = function () {
        URL.revokeObjectURL(tempUrl);
        if (!img.naturalWidth || !img.naturalHeight) {
          reject(new Error("Decoded image has invalid dimensions."));
          return;
        }
        resolve(img);
      };

      img.onerror = function () {
        URL.revokeObjectURL(tempUrl);
        reject(new Error("Could not decode \"" + (file.name || "image") + "\"."));
      };

      img.src = tempUrl;
    });
  }

  /**
   * Draw an image onto an offscreen canvas with the specified fit mode.
   * @param {HTMLImageElement} sourceImage
   * @param {number} targetWidth
   * @param {number} targetHeight
   * @param {"cover" | "contain" | "stretch"} fitMode
   * @param {string} backgroundColor
   * @returns {HTMLCanvasElement}
   */
  function renderToCanvas(sourceImage, targetWidth, targetHeight, fitMode, backgroundColor) {
    var srcW = sourceImage.naturalWidth || sourceImage.width;
    var srcH = sourceImage.naturalHeight || sourceImage.height;
    var w = Math.max(1, Math.round(targetWidth));
    var h = Math.max(1, Math.round(targetHeight));

    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;

    var ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable in this browser.");
    }

    ctx.fillStyle = backgroundColor || "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (fitMode === "cover") {
      var srcRatio = srcW / srcH;
      var dstRatio = w / h;
      var sx = 0;
      var sy = 0;
      var sWidth = srcW;
      var sHeight = srcH;

      if (srcRatio > dstRatio) {
        sWidth = srcH * dstRatio;
        sx = (srcW - sWidth) / 2;
      } else if (srcRatio < dstRatio) {
        sHeight = srcW / dstRatio;
        sy = (srcH - sHeight) / 2;
      }
      ctx.drawImage(sourceImage, sx, sy, sWidth, sHeight, 0, 0, w, h);
    } else if (fitMode === "contain") {
      var scale = Math.min(w / srcW, h / srcH);
      var drawW = srcW * scale;
      var drawH = srcH * scale;
      var dx = (w - drawW) / 2;
      var dy = (h - drawH) / 2;
      ctx.drawImage(sourceImage, dx, dy, drawW, drawH);
    } else {
      ctx.drawImage(sourceImage, 0, 0, w, h);
    }

    return canvas;
  }

  /**
   * Encode canvas contents to a Blob.
   * @param {HTMLCanvasElement} canvas
   * @param {string} mimeType
   * @param {number} quality
   * @returns {Promise<Blob>}
   */
  function canvasToBlob(canvas, mimeType, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(
        function (blob) {
          if (!blob) {
            reject(new Error("Browser failed to encode canvas output."));
            return;
          }
          resolve(blob);
        },
        mimeType,
        quality
      );
    });
  }

  /**
   * Binary search JPEG quality in [minQ, maxQ] to fit under targetBytes.
   * Returns the highest-quality blob <= targetBytes when possible.
   */
  async function searchQualityForCanvas(canvas, mimeType, targetBytes, minQ, maxQ, maxIterations) {
    var iterations = 0;

    // Fast path: check maxQuality first so already-small images keep crisp quality.
    var maxBlob = await canvasToBlob(canvas, mimeType, maxQ);
    iterations += 1;
    if (maxBlob.size <= targetBytes) {
      return {
        blob: maxBlob,
        quality: maxQ,
        iterations: iterations,
        hitTarget: true
      };
    }

    var low = minQ;
    var high = maxQ;
    var bestBlob = null;
    var bestQuality = minQ;
    var smallestBlob = maxBlob;
    var smallestQuality = maxQ;

    for (var i = 0; i < maxIterations; i++) {
      var mid = (low + high) / 2;
      var candidate = await canvasToBlob(canvas, mimeType, mid);
      iterations += 1;

      if (candidate.size < smallestBlob.size) {
        smallestBlob = candidate;
        smallestQuality = mid;
      }

      if (candidate.size <= targetBytes) {
        bestBlob = candidate;
        bestQuality = mid;
        low = mid;
      } else {
        high = mid;
      }

      if (high - low < 0.015 && bestBlob) {
        break;
      }
    }

    if (bestBlob) {
      return {
        blob: bestBlob,
        quality: bestQuality,
        iterations: iterations,
        hitTarget: true
      };
    }

    return {
      blob: smallestBlob,
      quality: smallestQuality,
      iterations: iterations,
      hitTarget: false
    };
  }

  /**
   * Resize and compress an image to hit an optional target KB size in browser memory.
   * @param {HTMLImageElement} sourceImage
   * @param {Object} [options]
   * @param {number} [options.targetWidth]
   * @param {number} [options.targetHeight]
   * @param {number|null} [options.targetKB]
   * @param {"cover"|"contain"|"stretch"} [options.fitMode="cover"]
   * @param {string} [options.mimeType="image/jpeg"]
   * @param {number} [options.minQuality=0.12]
   * @param {number} [options.maxQuality=0.95]
   * @param {number} [options.maxIterations=10]
   * @param {string} [options.backgroundColor="#ffffff"]
   * @param {boolean} [options.allowScaleFallback=true]
   */
  async function compressToTargetKB(sourceImage, options) {
    var opts = options || {};
    var srcW = sourceImage.naturalWidth || sourceImage.width;
    var srcH = sourceImage.naturalHeight || sourceImage.height;

    var width = Math.max(1, Math.round(opts.targetWidth || srcW));
    var height = Math.max(1, Math.round(opts.targetHeight || srcH));
    var fitMode = opts.fitMode || "cover";
    var mimeType = opts.mimeType || "image/jpeg";
    var minQuality = typeof opts.minQuality === "number" ? opts.minQuality : 0.12;
    var maxQuality = typeof opts.maxQuality === "number" ? opts.maxQuality : 0.95;
    var maxIterations = typeof opts.maxIterations === "number" ? opts.maxIterations : 10;
    var backgroundColor = opts.backgroundColor || "#ffffff";
    var allowScaleFallback = opts.allowScaleFallback !== false;

    var targetKB = typeof opts.targetKB === "number" && opts.targetKB > 0 ? opts.targetKB : null;
    var canvas = renderToCanvas(sourceImage, width, height, fitMode, backgroundColor);

    try {
      if (!targetKB) {
        var directQuality = typeof opts.defaultQuality === "number" ? opts.defaultQuality : 0.92;
        var directBlob = await canvasToBlob(canvas, mimeType, directQuality);
        return {
          blob: directBlob,
          width: width,
          height: height,
          sizeBytes: directBlob.size,
          quality: directQuality,
          iterations: 1,
          hitTarget: true,
          scaledDown: false
        };
      }

      var targetBytes = Math.round(targetKB * 1024);
      var totalIterations = 0;
      var result = await searchQualityForCanvas(
        canvas,
        mimeType,
        targetBytes,
        minQuality,
        maxQuality,
        maxIterations
      );
      totalIterations += result.iterations;

      // Try lower quality floor at the requested dimensions before downscaling.
      if (!result.hitTarget && minQuality > 0.05) {
        var deepResult = await searchQualityForCanvas(
          canvas,
          mimeType,
          targetBytes,
          0.05,
          minQuality,
          4
        );
        totalIterations += deepResult.iterations;
        if (deepResult.hitTarget || deepResult.blob.size < result.blob.size) {
          result = deepResult;
        }
      }

      // Iterative scale fallback if requested dimensions cannot fit under targetKB.
      var scaledDown = false;
      var finalWidth = width;
      var finalHeight = height;

      if (!result.hitTarget && allowScaleFallback) {
        var scale = 0.85;
        for (var step = 0; step < 6; step++) {
          var nextW = Math.max(32, Math.round(width * scale));
          var nextH = Math.max(32, Math.round(height * scale));
          if (nextW === finalWidth && nextH === finalHeight) break;

          canvas.width = 0;
          canvas.height = 0;
          canvas = renderToCanvas(sourceImage, nextW, nextH, fitMode, backgroundColor);
          finalWidth = nextW;
          finalHeight = nextH;
          scaledDown = true;

          var scaledSearch = await searchQualityForCanvas(
            canvas,
            mimeType,
            targetBytes,
            0.12,
            0.9,
            7
          );
          totalIterations += scaledSearch.iterations;

          if (scaledSearch.hitTarget || scaledSearch.blob.size < result.blob.size) {
            result = scaledSearch;
          }
          if (result.hitTarget) break;
          scale *= 0.85;
        }
      }

      return {
        blob: result.blob,
        width: finalWidth,
        height: finalHeight,
        sizeBytes: result.blob.size,
        quality: result.quality,
        iterations: totalIterations,
        hitTarget: result.hitTarget,
        scaledDown: scaledDown
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  global.KBCompressor = {
    isSupportedImageFile: isSupportedImageFile,
    loadImageFromFile: loadImageFromFile,
    compressToTargetKB: compressToTargetKB
  };
})(window);

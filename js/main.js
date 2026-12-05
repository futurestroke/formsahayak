(function () {
  "use strict";

  /**
   * Format byte counts into human-readable KB/MB units.
   * @param {number} bytes
   * @returns {string}
   */
  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  /**
   * Initialize responsive mobile navigation toggle.
   */
  function initNavigation() {
    var toggle = document.querySelector("[data-nav-toggle]");
    var menu = document.querySelector("[data-nav-menu]");
    if (!toggle || !menu) return;

    function closeMenu() {
      menu.classList.remove("is-open");
      toggle.setAttribute("aria-expanded", "false");
    }

    toggle.addEventListener("click", function () {
      var isOpen = menu.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });

    menu.addEventListener("click", function (event) {
      if (event.target.closest("a")) {
        closeMenu();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && menu.classList.contains("is-open")) {
        closeMenu();
        toggle.focus();
      }
    });
  }

  /**
   * Initialize homepage tool search and category filter pills.
   */
  function initToolCatalog() {
    var searchInput = document.querySelector("[data-search-input]");
    var clearBtn = document.querySelector("[data-search-clear]");
    var filterPills = Array.prototype.slice.call(
      document.querySelectorAll("[data-filter-pill]")
    );
    var cards = Array.prototype.slice.call(
      document.querySelectorAll("[data-tool-card]")
    );
    var sections = Array.prototype.slice.call(
      document.querySelectorAll("[data-category-section]")
    );
    var resultsCount = document.querySelector("[data-results-count]");
    var emptyState = document.querySelector("[data-empty-state]");
    var resetBtn = document.querySelector("[data-reset-filters]");

    if (!cards.length || !sections.length) return;

    var activeCategory = "all";

    function applyFilters() {
      var query = searchInput ? searchInput.value.trim().toLowerCase() : "";
      var visibleCount = 0;

      if (clearBtn) {
        clearBtn.hidden = query.length === 0;
      }

      cards.forEach(function (card) {
        var category = card.getAttribute("data-category") || "";
        var keywords = (card.getAttribute("data-keywords") || "").toLowerCase();
        var text = card.textContent.toLowerCase();

        var matchesCategory =
          activeCategory === "all" || category === activeCategory;
        var matchesQuery =
          query === "" || keywords.indexOf(query) !== -1 || text.indexOf(query) !== -1;

        var isVisible = matchesCategory && matchesQuery;
        card.hidden = !isVisible;
        if (isVisible) visibleCount += 1;
      });

      sections.forEach(function (section) {
        var sectionCards = section.querySelectorAll("[data-tool-card]");
        var hasVisible = Array.prototype.some.call(sectionCards, function (c) {
          return !c.hidden;
        });
        section.hidden = !hasVisible;
      });

      if (resultsCount) {
        resultsCount.textContent =
          "Showing " + visibleCount + (visibleCount === 1 ? " tool" : " tools");
      }

      if (emptyState) {
        emptyState.hidden = visibleCount > 0;
      }
    }

    function setCategory(category) {
      activeCategory = category;
      filterPills.forEach(function (pill) {
        var isActive = pill.getAttribute("data-filter-pill") === category;
        pill.classList.toggle("is-active", isActive);
        pill.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
      applyFilters();
    }

    if (searchInput) {
      searchInput.addEventListener("input", applyFilters);
      searchInput.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && searchInput.value !== "") {
          searchInput.value = "";
          applyFilters();
        }
      });
    }

    if (clearBtn && searchInput) {
      clearBtn.addEventListener("click", function () {
        searchInput.value = "";
        applyFilters();
        searchInput.focus();
      });
    }

    filterPills.forEach(function (pill) {
      pill.addEventListener("click", function () {
        setCategory(pill.getAttribute("data-filter-pill") || "all");
      });
    });

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        if (searchInput) searchInput.value = "";
        setCategory("all");
        if (searchInput) searchInput.focus();
      });
    }

    document.addEventListener("keydown", function (event) {
      if (
        event.key === "/" &&
        searchInput &&
        document.activeElement &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)
      ) {
        event.preventDefault();
        searchInput.focus();
      }
    });

    applyFilters();
  }

  /**
   * Initialize client-side in-memory drag-and-drop preview on placeholder tool pages.
   */
  function initPlaceholderDropzone() {
    var dropzone = document.querySelector("[data-dropzone]");
    if (!dropzone) return;

    var fileInput = dropzone.querySelector("input[type='file']");
    var previewBox = document.querySelector("[data-file-preview]");
    var previewList = document.querySelector("[data-file-preview-list]");
    var clearFilesBtn = document.querySelector("[data-clear-files]");

    if (!fileInput || !previewBox || !previewList) return;

    function renderFiles(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      previewList.innerHTML = "";

      if (!files.length) {
        previewBox.hidden = true;
        return;
      }

      files.forEach(function (file) {
        var item = document.createElement("li");
        item.className = "file-preview-item";

        var nameSpan = document.createElement("span");
        nameSpan.className = "file-name";
        nameSpan.textContent = file.name;

        var metaSpan = document.createElement("span");
        metaSpan.className = "file-meta";
        var fileType = file.type || "Unknown type";
        metaSpan.textContent = formatFileSize(file.size) + " • " + fileType;

        item.appendChild(nameSpan);
        item.appendChild(metaSpan);
        previewList.appendChild(item);
      });

      previewBox.hidden = false;
    }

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
        renderFiles(event.dataTransfer.files);
      }
    });

    fileInput.addEventListener("change", function () {
      renderFiles(fileInput.files);
    });

    if (clearFilesBtn) {
      clearFilesBtn.addEventListener("click", function () {
        fileInput.value = "";
        renderFiles([]);
      });
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    initNavigation();
    initToolCatalog();
    initPlaceholderDropzone();
  });

  window.DocPrepUI = {
    formatFileSize: formatFileSize
  };
})();

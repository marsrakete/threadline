/**
 * Returns an ISO date part for an archive filename.
 * @param {string} value - Preferred date value.
 * @param {Date} fallbackDate - Date used when the preferred value is empty.
 * @returns {string} Date in YYYY-MM-DD form.
 */
export function formatArchiveDatePart(value, fallbackDate = new Date()) {
  const preferredDate = String(value || "").slice(0, 10);
  if (preferredDate) {
    return preferredDate;
  }
  return fallbackDate.toISOString().slice(0, 10);
}

/**
 * Builds the shared base filename for media-export part archives.
 * @param {string} actor - Requested actor handle or DID.
 * @param {string} fallbackActor - Account label to use when no actor was requested.
 * @param {Date} exportDate - Date used in the generated filename.
 * @returns {string} Base filename without the ZIP suffix.
 */
export function buildArchiveMediaFileBaseName(actor, fallbackActor, exportDate = new Date()) {
  let targetHandle = String(actor || fallbackActor || "account")
    .replace(/^@+/, "")
    .trim()
    .replace(/[^\w.-]+/g, "-");
  if (!targetHandle) {
    targetHandle = "account";
  }
  return `threadline-media-${targetHandle}-${formatArchiveDatePart("", exportDate)}`;
}

/**
 * Builds the suggested filename for one media-export part archive.
 * @param {string} baseName - Shared base name of the export.
 * @param {number} batchIndex - Zero-based batch index.
 * @param {number} batchCount - Total number of batches.
 * @returns {string} Suggested ZIP filename for the batch.
 */
export function buildArchiveMediaPartFileName(baseName, batchIndex, batchCount) {
  const partLabel = String(batchIndex + 1).padStart(3, "0");
  const totalLabel = String(batchCount).padStart(3, "0");
  return `${baseName}-part-${partLabel}-of-${totalLabel}.zip`;
}
/**
 * Binds Archive preference controls and date-range changes.
 * @param {object} elements - Archive preference controls.
 * @param {object} actions - Preference persistence and refresh callbacks.
 * @returns {number} Number of listeners bound.
 */
export function bindArchivePreferenceEvents(elements = {}, actions = {}) {
  let boundCount = 0;
  const bind = (target, type, handler) => {
    if (!target || typeof handler !== "function") {
      return;
    }
    target.addEventListener(type, handler);
    boundCount += 1;
  };
  bind(elements.scope, "change", actions.scopeChange);
  bind(elements.sourceInput, "input", actions.sourceInput);
  bind(elements.sourceInput, "blur", actions.sourceBlur);
  bind(elements.contentMode, "change", actions.preferenceChange);
  bind(elements.conversationContext, "change", actions.preferenceChange);
  bind(elements.bandSize, "change", actions.summaryPreferenceChange);
  bind(elements.imageSize, "change", actions.preferenceChange);
  bind(elements.threadImportMode, "change", actions.preferenceChange);
  bind(elements.metrics, "change", actions.preferenceChange);
  bind(elements.threads, "change", actions.summaryPreferenceChange);
  bind(elements.pdfIndent, "change", actions.preferenceChange);
  bind(elements.livePreview, "change", actions.livePreviewChange);
  bind(elements.waveSize, "change", actions.preferenceChange);
  bind(elements.fromInput, "change", actions.fromChange);
  bind(elements.toInput, "change", actions.toChange);
  return boundCount;
}

/**
 * Binds Archive loading, import and reset controls.
 * @param {object} elements - Archive action controls and import input.
 * @param {object} actions - Callbacks for the declared user actions.
 * @returns {number} Number of listeners bound.
 */
export function bindArchiveActionEvents(elements = {}, actions = {}) {
  let boundCount = 0;
  const bind = (target, type, handler) => {
    if (!target || typeof handler !== "function") {
      return;
    }
    target.addEventListener(type, handler);
    boundCount += 1;
  };
  bind(elements.nextWaveButton, "click", actions.nextWaveClick);
  bind(elements.threadUrlInput, "keydown", actions.threadUrlKeydown);
  bind(elements.loadThreadUrlButton, "click", actions.loadThreadUrlClick);
  bind(elements.importButton, "click", actions.importClick);
  bind(elements.resetButton, "click", actions.resetClick);
  bind(elements.pauseButton, "click", actions.pauseClick);
  bind(elements.resumeButton, "click", actions.resumeClick);
  bind(elements.cancelButton, "click", actions.cancelClick);
  bind(elements.exportZipButton, "click", actions.exportZipClick);
  bind(elements.exportMediaZipButton, "click", actions.exportMediaZipClick);
  bind(elements.exportHtmlButton, "click", actions.exportHtmlClick);
  bind(elements.exportHtmlCompactButton, "click", actions.exportHtmlCompactClick);
  bind(elements.exportPdfButton, "click", actions.exportPdfClick);
  bind(elements.zipScriptCopyButton, "click", actions.zipScriptCopyClick);
  bind(elements.importInput, "change", actions.importInputChange);
  bind(elements.checkPostEditButton, "click", actions.checkPostEditClick);
  bind(elements.savedSearchesButton, "click", actions.savedSearchesClick);
  bind(elements.actionsExportHtmlButton, "click", actions.actionsExportHtmlClick);
  bind(elements.actionsExportHtmlCompactButton, "click", actions.actionsExportHtmlCompactClick);
  bind(elements.progressExportHtmlCompactButton, "click", actions.progressExportHtmlCompactClick);
  bind(elements.actionsExportPdfButton, "click", actions.exportPdfClick);
  bind(elements.expertModeToggle, "change", actions.expertModeChange);
  bind(elements.expertModeToggle, "change", actions.expertModeChange);
  return boundCount;
}

/**
 * Binds export actions on one rendered archive result card.
 * @param {object} elements - ZIP, HTML and PDF export buttons.
 * @param {object} actions - Export callbacks for the result catalog.
 * @returns {number} Number of listeners bound.
 */
export function bindArchiveResultExportEvents(elements = {}, actions = {}) {
  let boundCount = 0;
  const bindings = [
    [elements.zipButton, actions.zipClick],
    [elements.htmlButton, actions.htmlClick],
    [elements.pdfButton, actions.pdfClick],
  ];
  bindings.forEach(([target, handler]) => {
    if (!target || typeof handler !== "function") {
      return;
    }
    target.addEventListener("click", handler);
    boundCount += 1;
  });
  return boundCount;
}

/**
 * Binds the Post-Edit-Check dialog controls.
 * @param {object} elements - Input, submit, close and dialog elements.
 * @param {object} actions - Explicit callbacks for loading and closing the dialog.
 * @returns {number} Number of listeners bound.
 */
export function bindPostEditCheckDialogEvents(elements = {}, actions = {}) {
  let boundCount = 0;
  const bind = (target, type, handler) => {
    if (!target || typeof handler !== "function") {
      return;
    }
    target.addEventListener(type, handler);
    boundCount += 1;
  };
  bind(elements.urlInput, "keydown", actions.urlKeydown);
  bind(elements.submitButton, "click", actions.submitClick);
  bind(elements.closeTopButton, "click", actions.close);
  bind(elements.closeButton, "click", actions.close);
  bind(elements.dialog, "cancel", actions.cancel);
  return boundCount;
}

/** Creates the post-edit inspection dialog independently of application globals.
 * @param {object} elements - Dialog, URL field, status/result and text/date elements.
 * @param {object} adapters - document, translate, timestamp, compare, request, schedule and source callbacks.
 * @returns {object} Frozen rendering, reset, dialog and read-only check operations.
 */
export function createPostEditCheckController(elements, adapters) {
  for (const name of ['translate','timestamp','compare','request','schedule','source']) {
    if (typeof adapters?.[name] !== 'function') { throw new TypeError('Post edit controller requires ' + name); }
  }
  const { document, translate: t, timestamp: formatHistoryTimestamp, compare: getCurrentPostEditTokenStates, request: sendToServiceWorker, schedule, source } = adapters;
  const { current: postEditCheckCurrent, status: postEditCheckStatus, created: postEditCheckCreated, updated: postEditCheckUpdated,
    original: postEditCheckOriginal, result: postEditCheckResult, url: postEditCheckUrlInput, dialog: postEditCheckDialog } = elements;
  /** Renders current text with adjacent inserted tokens grouped into marks.
   * @param {string} originalText - Previous text. @param {string} currentText - Current text. @returns {void} Updated text view. */
  function renderPostEditCurrentText(originalText, currentText) {
    postEditCheckCurrent.replaceChildren();
    const tokenStates = getCurrentPostEditTokenStates(originalText, currentText);
    let changedRun = null;

    tokenStates.forEach(({ token, changed }) => {
      if (!changed) {
        changedRun = null;
        postEditCheckCurrent.append(document.createTextNode(token));
        return;
      }
      if (!changedRun) {
        changedRun = document.createElement("mark");
        changedRun.className = "post-edit-difference";
        postEditCheckCurrent.appendChild(changedRun);
      }
      changedRun.append(document.createTextNode(token));
    });
  }

  /** Shows detected edit metadata. @param {object} result - Read-only worker result. @returns {void} Updated dialog. */
  function renderPostEditCheckResult(result) {
    let statusKey = "postEditCheckDetected";
    if (result.source === "bluesky") {
      if (result.historyAvailable && result.versions?.length > 1) {
        statusKey = "postEditCheckBlueskyDetected";
      } else {
        statusKey = "postEditCheckBlueskyHistoryUnavailable";
      }
    }
    postEditCheckStatus.textContent = t(statusKey);
    postEditCheckStatus.classList.add("is-edited");
    postEditCheckCreated.textContent = formatHistoryTimestamp(result.createdAt);
    postEditCheckUpdated.textContent = formatHistoryTimestamp(result.updatedAt);
    postEditCheckOriginal.textContent = result.originalText;
    renderPostEditCurrentText(result.originalText, result.text);
    if (result.source === "bluesky" && Array.isArray(result.versions)) {
      const history = document.createElement("ol");
      history.className = "post-edit-version-history";
      for (const version of result.versions) {
        const item = document.createElement("li");
        const heading = document.createElement("strong");
        heading.textContent = version.isCurrent ? t("postEditCheckCurrentVersion") : t("postEditCheckPreviousVersion");
        const date = document.createElement("time");
        date.textContent = formatHistoryTimestamp(version.editedAt || version.createdAt);
        const text = document.createElement("p");
        text.textContent = version.text;
        item.append(heading, date, text);
        history.appendChild(item);
      }
      postEditCheckResult.appendChild(history);
    }
    postEditCheckResult.hidden = false;
  }

  /** Clears all previous metadata and text. @returns {void} Empty result view. */
  function resetPostEditCheckResult() {
    postEditCheckStatus.textContent = "";
    postEditCheckStatus.className = "post-edit-check-status settings-note";
    postEditCheckResult.hidden = true;
    postEditCheckCreated.textContent = "";
    postEditCheckUpdated.textContent = "";
    postEditCheckOriginal.textContent = "";
    postEditCheckCurrent.replaceChildren();
    postEditCheckResult.querySelectorAll(".post-edit-version-history").forEach((history) => history.remove());
  }

  /** Opens the dialog with the current source URL. @returns {void} Focused input. */
  function openPostEditCheckDialog() {
    resetPostEditCheckResult();
    postEditCheckUrlInput.value = String(source() || "").trim();
    postEditCheckDialog.showModal();
    schedule(() => {
      postEditCheckUrlInput.focus();
      if (postEditCheckUrlInput.value) {
        postEditCheckUrlInput.select();
      }
    }, 0);
  }

  /** Closes an open dialog safely. @returns {void} Closed dialog. */
  function closePostEditCheckDialog() {
    if (postEditCheckDialog.open) {
      postEditCheckDialog.close();
    }
  }

  /** Reads edit metadata and renders its result. @returns {Promise<void>} Read-only request completion. */
  async function checkPostEditMetadata() {
    const url = String(postEditCheckUrlInput.value || "").trim();
    if (!url) {
      throw new Error(t("postEditCheckInvalidUrl"));
    }

    resetPostEditCheckResult();
    postEditCheckStatus.textContent = t("postEditCheckLoading");
    const result = await sendToServiceWorker("CHECK_POST_EDIT", { url }, { timeoutMs: 120000 });

    if (result?.blueskyHistoryAvailable && !result.isEdited) {
      postEditCheckStatus.textContent = t("postEditCheckBlueskyNoEdit");
      postEditCheckStatus.classList.add("is-unedited");
      return;
    }
    if (!result?.isEdited) {
      postEditCheckStatus.textContent = t("postEditCheckNotDetected");
      postEditCheckStatus.classList.add("is-unedited");
      return;
    }

    renderPostEditCheckResult(result);
  }
  return Object.freeze({ renderCurrent: renderPostEditCurrentText, render: renderPostEditCheckResult, reset: resetPostEditCheckResult,
    open: openPostEditCheckDialog, close: closePostEditCheckDialog, check: checkPostEditMetadata });
}

/** Builds an archive filename from account and export date.
 * @param {object} catalog - Archive manifest.
 * @param {string} account - Fallback account handle.
 * @returns {string} Safe archive base name.
 */
export function buildArchiveFileBaseName(catalog, account) {
  const handle = String(catalog?.manifest?.account?.handle || account || "account").replace(/[^\w.-]+/g, "-");
  const datePart = formatArchiveDatePart(catalog?.manifest?.exportedAt);
  return `threadline-archive-${handle}-${datePart}`;
}

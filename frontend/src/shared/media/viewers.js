import { imageData, imageButton, isPreviewImage } from "./preview.js";
import { tr, localError } from "../i18n/index.js";
import { btn, $ } from "../dom.js";
import { icon } from "../icons.js";

export function createMedia({ api, dom, session, signal, renderDocument }) {
  // Avoid refetching the entire thread on every streamed token. A later turn
  // may overwrite the same filename, so it must not inherit an earlier preview.
  const mediaRequests = new Map();
  function previewRequest(id, op, args) {
    const key = JSON.stringify([
      session.state.epoch,
      id,
      session.state.turns?.[id],
      session.state.revisions?.[id],
      op,
      args,
    ]);
    const cached = mediaRequests.get(key);
    if (cached && cached.expires > Date.now()) return cached.promise;
    if (mediaRequests.size >= 12)
      mediaRequests.delete(mediaRequests.keys().next().value);
    const promise = api(op, { id, ...args }).catch((error) => {
      if (mediaRequests.get(key)?.promise === promise)
        mediaRequests.delete(key);
      throw error;
    });
    mediaRequests.set(key, { promise, expires: Date.now() + 60000 });
    return promise;
  }
  function loadAgentMedia(root, id) {
    root.mediaObserver?.disconnect();
    const { documentHref } = root.dataset;
    const refs = root.querySelectorAll(
      documentHref
        ? "a[data-image][data-inline]"
        : "a[data-image], a[data-video], .agentImage",
    );
    if (!refs.length) return;
    const box = documentHref ? root : root.closest(".history");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          showPreview(entry.target);
        }
      },
      { root: box, rootMargin: "250px" },
    );
    root.mediaObserver = observer;
    for (const ref of refs) observer.observe(ref);
    function markUnavailable(ref) {
      if (ref.hasAttribute("data-inline"))
        ref.dataset.previewError = tr("[無法預覽附件]");
    }
    async function showPreview(ref, attempt = 0) {
      const video = ref.dataset.video;
      const href = video || ref.dataset.image;
      const args = href
        ? { href, documentHref }
        : { itemId: ref.dataset.itemId };
      try {
        const media = await previewRequest(
          id,
          video ? "video" : "agentImage",
          args,
        );
        if (!ref.isConnected || !root.contains(ref)) return;
        const atBottom =
          !documentHref &&
          !ref.closest(".process") &&
          box.scrollHeight - box.scrollTop - box.clientHeight < 90;
        if (video) {
          // The modal owns playback and seeking. The preview never autoplays.
          const preview = document.createElement("video");
          preview.preload = "metadata";
          preview.muted = true;
          preview.playsInline = true;
          preview.setAttribute("aria-hidden", "true");
          const frame = document.createElement("span");
          frame.className = "videoFrame";
          frame.append(preview);
          preview.onerror = () => frame.remove();
          preview.src = media.url + "#t=0.01";
          ref.prepend(frame);
        } else {
          if (!isPreviewImage(media.url)) throw Error();
          if (href) {
            const img = document.createElement("img");
            img.alt = "";
            img.onerror = () => {
              img.remove();
              ref.classList.remove("imagePreview");
              markUnavailable(ref);
            };
            img.src = media.url;
            ref.classList.add("imagePreview");
            ref.prepend(img);
          } else ref.innerHTML = imageButton(media.url);
        }
        if (atBottom) {
          box.scrollTop = box.scrollHeight;
          const top = box.scrollTop;
          ref.querySelector("img")?.addEventListener(
            "load",
            () => {
              if (ref.isConnected && box.scrollTop >= top - 2)
                box.scrollTop = box.scrollHeight;
            },
            { once: true },
          );
        }
      } catch {
        if (session.running(id) && attempt < 2) {
          setTimeout(
            () => {
              if (ref.isConnected && root.contains(ref) && session.running(id))
                showPreview(ref, attempt + 1);
            },
            1000 * (attempt + 1),
          );
          return;
        }
        if (!href) ref.textContent = tr("圖片無法預覽，原檔可能已移動");
        else if (!video) markUnavailable(ref);
        // Leave the original link usable if a render is still writing the file.
      }
    }
  }
  const localImages = new Map();
  async function loadLocalImages(log, id) {
    for (const node of log.querySelectorAll(".localImage")) {
      if (!node.isConnected) break;
      const { itemId, index } = node.dataset;
      const key = JSON.stringify([id, itemId, index]);
      if (!localImages.has(key)) {
        if (localImages.size >= 10)
          localImages.delete(localImages.keys().next().value);
        localImages.set(
          key,
          api("attachment", { id, itemId, index: Number(index) }).catch(
            () => null,
          ),
        );
      }
      const image = await localImages.get(key);
      if (imageData.test(image?.url)) node.innerHTML = imageButton(image.url);
      else node.textContent = tr("圖片無法預覽，原檔可能已移動");
    }
  }
  function addCopyButtons(log) {
    for (const block of log.querySelectorAll("pre, table, .katex-display")) {
      if (block.parentElement.closest("table")) continue;
      const label = block.matches("pre")
        ? tr("複製區塊")
        : block.matches("table")
          ? tr("複製表格（以定位字元分欄）")
          : tr("複製 LaTeX 公式");
      const wrapper = document.createElement(
        block.matches(".katex-display") ? "span" : "div",
      );
      wrapper.className = "copyBlock";
      block.replaceWith(wrapper);
      wrapper.append(block);
      wrapper.insertAdjacentHTML(
        "beforeend",
        btn(
          "copyBlock",
          label,
          icon("copy") + "<span>" + tr("複製") + "</span>",
          "copyButton",
        ),
      );
    }
  }
  function blockText(block) {
    // Read the original whitespace, even when the browser wraps or scrolls it.
    if (block.matches("pre")) return block.textContent;
    if (block.matches(".katex-display"))
      return block.querySelector('annotation[encoding="application/x-tex"]')
        .textContent;
    return Array.from(block.rows, (row) =>
      Array.from(row.cells, (cell) => {
        const copy = cell.cloneNode(true);
        for (const math of copy.querySelectorAll(".katex"))
          math.replaceWith(math.querySelector("annotation").textContent);
        for (const br of copy.querySelectorAll("br")) br.replaceWith(" ");
        return copy.textContent.replace(/[\t\r\n]+/g, " ");
      }).join("\t"),
    ).join("\n");
  }
  async function copyBlock(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      dom.popup(
        tr("請手動複製"),
        '<textarea class="field" rows="8" readonly aria-label="' +
          tr("區塊內容") +
          '"></textarea>',
        "copy",
      );
      const field = $("#body textarea");
      field.value = text;
      field.select();
      return false;
    }
    return true;
  }
  function markCopied(button) {
    clearTimeout(button.resetCopy);
    button.innerHTML = icon("check") + "<span>" + tr("已複製") + "</span>";
    button.setAttribute("aria-label", tr("已複製"));
    button.classList.add("copied");
    button.resetCopy = setTimeout(() => {
      button.innerHTML = icon("copy") + "<span>" + tr("複製") + "</span>";
      button.setAttribute("aria-label", button.title);
      button.classList.remove("copied");
    }, 1600);
  }
  async function showText(id, href) {
    dom.popup(
      tr("預覽文字檔"),
      '<div id="textPreview" role="status"></div>',
      "text",
    );
    const preview = $("#textPreview");
    preview.textContent = tr("載入中…");
    const request = new AbortController();
    const cancel = () => request.abort();
    dom.dialog.addEventListener("close", cancel, { once: true });
    try {
      const { name, text } = await api(
        "readText",
        { id, href },
        request.signal,
      );
      if (!dom.dialog.open || !preview.isConnected) return;
      $("#title").textContent = name;
      if (!text) {
        preview.textContent = tr("文字檔是空的。");
        return;
      }
      renderDocument(preview, name, text);
      addCopyButtons(preview);
      preview.dataset.id = id;
      preview.dataset.documentHref = href;
      loadAgentMedia(preview, id);
      dom.dialog.addEventListener(
        "close",
        () => preview.mediaObserver?.disconnect(),
        { once: true, signal },
      );
    } catch (err) {
      if (request.signal.aborted) return;
      if (
        /\.(md|markdown)(?:[?#]|$)/i.test(href) &&
        err.message === "請選擇 TXT 檔案。"
      )
        preview.textContent = tr(
          "請等任務結束後重啟 {appName} 後台，以預覽 SVG 和 Markdown。",
        );
      else
        preview.textContent =
          err.message === "未知操作"
            ? tr("請重新啟動 {appName} 後台以支援文字檔預覽。")
            : localError(err.message);
    } finally {
      dom.dialog.removeEventListener("close", cancel);
    }
  }
  const videoViewer = $("#videoViewer");
  const player = $("#videoViewer video");
  const videoStatus = $("#videoViewer [role=status]");
  const downloadVideo = $("#videoViewer a");
  let videoRequest;
  async function showVideo(id, href, source) {
    const request = new AbortController();
    videoRequest = request;
    $("#videoTitle").textContent = tr("影片預覽");
    videoStatus.textContent = tr("正在載入影片…");
    videoViewer.showModal();
    try {
      if (source instanceof File) {
        const url = URL.createObjectURL(source);
        request.signal.addEventListener(
          "abort",
          () => URL.revokeObjectURL(url),
          { once: true },
        );
        source = { url, name: source.name };
      }
      const { url, name } =
        source ?? (await api("video", { id, href }, request.signal));
      if (request.signal.aborted || !videoViewer.open) return;
      $("#videoTitle").textContent = name;
      downloadVideo.href = url;
      downloadVideo.download = name;
      downloadVideo.textContent = tr("下載 MP4").replace(
        "MP4",
        name.split(".").pop().toUpperCase(),
      );
      downloadVideo.hidden = false;
      player.hidden = false;
      player.src = url;
      await player.play();
    } catch (err) {
      if (request.signal.aborted || err.name === "AbortError") return;
      videoStatus.textContent =
        err.name === "NotAllowedError"
          ? tr("請按播放器的播放鍵。")
          : err.message === "未知操作"
            ? tr("請重新啟動 {appName} 後台以支援影片播放。")
            : err.name === "NotSupportedError"
              ? tr("無法播放，請下載影片後開啟。")
              : localError(err.message);
    }
  }
  player.onloadeddata = player.onplaying = () => (videoStatus.textContent = "");
  player.onerror = () => {
    if (videoViewer.open)
      videoStatus.textContent = tr("影片載入失敗，請重新開啟連結或下載影片。");
  };
  videoViewer.onclose = () => {
    videoRequest?.abort();
    player.pause();
    player.removeAttribute("src");
    player.load();
    player.hidden = true;
    downloadVideo.removeAttribute("href");
    downloadVideo.hidden = true;
  };
  signal.addEventListener(
    "abort",
    () => {
      videoRequest?.abort();
      videoViewer.onclose = null;
      player.onloadeddata = player.onplaying = player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      mediaRequests.clear();
      localImages.clear();
    },
    { once: true },
  );
  return {
    previewRequest,
    loadAgentMedia,
    loadLocalImages,
    addCopyButtons,
    blockText,
    markCopied,
    copyBlock,
    showText,
    showVideo,
  };
}

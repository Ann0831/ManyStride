import { uiEvents } from "../eventNames.js";
import { tr } from "../../shared/i18n/index.js";
import { isPreviewImage } from "../../shared/media/preview.js";

export function createMediaHandlers({ uiBus, media, api }) {
  uiBus.on(uiEvents.copyBlock, ({ text }) => media.copyBlock(text));
  uiBus.on(uiEvents.file, async ({ kind, id, href, documentHref }) => {
    if (kind === "text") return media.showText(id, href);
    if (kind === "video") return media.showVideo(id, href);
    if (kind === "image") {
      const image = await media
        .previewRequest(id, "agentImage", { href, documentHref })
        .catch((error) => {
          if (
            /\.svg(?:[?#]|$)/i.test(href) &&
            error.message === "請選擇 圖片 檔案。"
          )
            throw Error(
              tr("請等任務結束後重啟 {appName} 後台，以預覽 SVG 和 Markdown。"),
            );
          return null;
        });
      if (!isPreviewImage(image?.url))
        throw Error(tr("圖片無法預覽，原檔可能已移動"));
      return image.url;
    }
    if (kind === "html") return api("openHtml", { id, href });
    if (kind === "presentation") {
      try {
        return await api("openPresentation", { id, href });
      } catch (error) {
        if (error.message === "未知操作")
          throw Error(tr("請重新啟動 {appName} 後台以開啟簡報。"));
        throw error;
      }
    }
  });
}

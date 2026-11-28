import { useEffect } from "react";

const MODAL_SELECTOR = '.modal-mask, [role="dialog"], [class*="modal" i], [class*="Modal"], .disclaimer';

function isAuditable(element) {
  if (!element || element.closest('[aria-hidden="true"]')) return false;
  if (element.closest(".katex-mathml, .sr-only, [hidden]")) return false;
  if (element.matches("script, style, noscript, template")) return false;
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

function hasVisibleArea(rect) {
  return rect.width > 0 && rect.height > 0;
}

function overlapArea(a, b) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

function imageFilename(src) {
  const path = String(src || "").split(/[?#]/, 1)[0];
  const filename = path.split("/").filter(Boolean).pop();
  if (!filename) return "(no src)";
  try {
    return decodeURIComponent(filename);
  } catch (error) {
    return filename;
  }
}

function elementClass(element) {
  const className = typeof element.className === "string"
    ? element.className
    : element.getAttribute("class");
  return className?.trim() || "(no class)";
}

function textLeafRects() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent.trim()) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      return isAuditable(parent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const rects = [];
  let node = walker.nextNode();
  while (node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (hasVisibleArea(rect)) rects.push({ element: node.parentElement, rect, text: node.textContent.trim() });
    }
    node = walker.nextNode();
  }
  return rects;
}

function findOverlaps() {
  // 弹层会主动覆盖页面内容；关闭后 MutationObserver 会重新检查。
  if (document.querySelector(MODAL_SELECTOR)) return [];

  const images = [...document.querySelectorAll("img")]
    .filter(isAuditable)
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => hasVisibleArea(rect));
  if (images.length === 0) return [];

  const overlaps = [];
  for (const text of textLeafRects()) {
    for (const image of images) {
      if (text.element.contains(image.element) || image.element.contains(text.element)) continue;
      const area = overlapArea(image.rect, text.rect);
      if (area <= 0) continue;
      overlaps.push({
        area: Math.round(area),
        image: imageFilename(image.element.currentSrc || image.element.src),
        text: text.text.slice(0, 24),
        textClass: elementClass(text.element),
      });
    }
  }
  return overlaps;
}

export default function OverlapAudit() {
  useEffect(() => {
    let timer = 0;
    let disposed = false;
    const baseTitle = document.title;

    const run = () => {
      if (disposed) return;
      const overlaps = findOverlaps();
      if (overlaps.length > 0) {
        const details = overlaps
          .map((item) => `image=${item.image} text="${item.text}" area=${item.area} textClass="${item.textClass}"`)
          .join(" | ");
        console.warn(`[OVERLAP] ${details}`);
        document.title = `OVERLAP:${overlaps.length}`;
      } else if (document.title.startsWith("OVERLAP:")) {
        document.title = baseTitle;
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(run, 120);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "src", "style"],
    });
    window.addEventListener("load", schedule, true);
    window.addEventListener("resize", schedule);
    schedule();

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("load", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return null;
}

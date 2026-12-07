import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useApp } from "../App";
import * as api from "../lib/api";
import {
  getAiWeb, getLlm, setAiWeb,
} from "../lib/store";
import { useAiThinking } from "../lib/useAiThinking";
import Markdown from "./Markdown";

const AGENT_NAME = "拾阶";
const WELCOME = "嗨，我是拾阶。今天想随便聊聊，还是遇到哪道高数题了？";
const MAX_IMAGES = 4;
const MAX_IMAGE_SIDE = 1280;
const MAX_DOCUMENT_CHARS = 20000;
const SESSIONS_KEY = "homechat.sessions.v1";
const ACTIVE_SESSION_KEY = "homechat.active.v1";
const MAX_SESSIONS = 50;
const MAX_SESSION_MESSAGES = 200;
const API_CONTEXT_MESSAGES = 40;
const NEW_SESSION_TITLE = "新对话";
const SUGGESTIONS = [
  "今天有点累，陪我聊两句",
  "帮我想想这道题从哪下手",
  "讲个和数学有关的小故事",
];

function keepRecentMessages(messages) {
  return messages.slice(-MAX_SESSION_MESSAGES);
}

function createSessionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `homechat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createSession(now = Date.now()) {
  return {
    id: createSessionId(),
    title: NEW_SESSION_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function sortSessions(sessions) {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
}

function titleFromText(text) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  return Array.from(normalized).slice(0, 20).join("") || NEW_SESSION_TITLE;
}

function storedMessage(message) {
  const result = {
    role: message.role,
    content: String(message.content || ""),
  };
  if (message.images?.length) {
    result.images = message.images.map(() => ({ hasImage: true }));
  }
  const documentName = message.docName || message.document?.name;
  if (documentName) result.docName = String(documentName);
  return result;
}

function hydrateMessage(message) {
  const images = Array.isArray(message?.images)
    ? message.images
      .map((image) => (
        image?.url
          ? {
            url: String(image.url),
            name: String(image.name || "图片"),
            width: Number(image.width || 0),
            height: Number(image.height || 0),
          }
          : { hasImage: true }
      ))
    : [];
  return {
    role: message?.role === "assistant" ? "assistant" : "user",
    content: String(message?.content || ""),
    ...(images.length ? { images } : {}),
    ...(message?.docName ? { docName: String(message.docName) } : {}),
  };
}

function serializeSessions(sessions) {
  return sessions.slice(0, MAX_SESSIONS).map((session) => ({
    id: session.id,
    title: session.title || NEW_SESSION_TITLE,
    createdAt: Number(session.createdAt) || Date.now(),
    updatedAt: Number(session.updatedAt) || Date.now(),
    messages: keepRecentMessages(session.messages || []).map(storedMessage),
  }));
}

function loadChatState() {
  let raw = "";
  try {
    raw = window.localStorage.getItem(SESSIONS_KEY) || "";
  } catch (error) {
    raw = "";
  }

  let parsed = [];
  try {
    const value = raw ? JSON.parse(raw) : [];
    if (Array.isArray(value)) parsed = value;
  } catch (error) {
    parsed = [];
  }

  const normalized = parsed
    .filter((session) => session && typeof session === "object")
    .map((session, index) => {
      const now = Date.now() - index;
      return {
        id: String(session.id || createSessionId()),
        title: String(session.title || NEW_SESSION_TITLE),
        createdAt: Number(session.createdAt) || now,
        updatedAt: Number(session.updatedAt) || now,
        messages: keepRecentMessages(
          Array.isArray(session.messages) ? session.messages : [],
        ).map(hydrateMessage),
      };
    });

  const overflow = Math.max(0, normalized.length - MAX_SESSIONS);
  let sessions = sortSessions(normalized).slice(0, MAX_SESSIONS);
  let activeId = "";
  try {
    activeId = window.localStorage.getItem(ACTIVE_SESSION_KEY) || "";
  } catch (error) {
    activeId = "";
  }
  if (!sessions.length) sessions = [createSession()];
  if (!sessions.some((session) => session.id === activeId)) {
    activeId = sessions[0].id;
  }

  return {
    sessions,
    activeId,
    notice: overflow ? `对话已达 ${MAX_SESSIONS} 个上限，已自动删除最旧对话` : "",
  };
}

function relativeSessionTime(value) {
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const thatDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  if (thatDay === today) return "今天";
  if (thatDay === today - 24 * 60 * 60 * 1000) return "昨天";
  return date.toLocaleDateString("zh-CN", {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "numeric",
    day: "numeric",
  });
}

function imageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片读取失败，请重新选择"));
    reader.readAsDataURL(file);
  });
}

function imageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("这张图片暂时无法识别，请换一张"));
    image.src = src;
  });
}

async function compressImage(file) {
  if (!String(file.type || "").startsWith("image/")) {
    throw new Error("请选择图片文件");
  }
  const source = await imageDataUrl(file);
  const image = await imageElement(source);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error("图片尺寸无法识别，请换一张");
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  let dataUrl = source;
  if (scale < 1) {
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法压缩这张图片");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    dataUrl = canvas.toDataURL("image/jpeg", 0.86);
  }
  if (dataUrl.length > 3 * 1024 * 1024) {
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法压缩这张图片");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  }
  return {
    url: dataUrl,
    name: file.name || "图片",
    width: targetWidth,
    height: targetHeight,
  };
}

async function extractDocument(file) {
  const name = String(file.name || "文档");
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (!["pdf", "docx", "txt", "md"].includes(extension)) {
    throw new Error("只支持 PDF、DOCX、TXT 和 Markdown 文档");
  }
  let result;
  if (extension === "txt" || extension === "md") {
    const text = await file.text();
    result = {
      name,
      text: text.slice(0, MAX_DOCUMENT_CHARS),
      original_chars: text.length,
      truncated: text.length > MAX_DOCUMENT_CHARS,
    };
  } else {
    result = await api.aiExtractDocument(file);
  }
  const text = String(result?.text || "").trim();
  if (!text) throw new Error("没有从文档里读到文字");
  return {
    name: String(result?.name || name),
    text: text.slice(0, MAX_DOCUMENT_CHARS),
    chars: text.length,
    originalChars: Number(result?.original_chars || text.length),
    truncated: Boolean(result?.truncated),
  };
}

function apiMessages(messages) {
  return messages.map((message) => {
    const document = message.role === "user" ? message.document : null;
    const documentText = document
      ? `\n\n【附件文档：${document.name}${document.truncated ? "（已截断）" : ""}】\n${document.text}`
      : "";
    return {
      role: message.role,
      content: `${message.content || ""}${documentText}`,
      ...(message.images?.length
        ? { images: message.images.map((image) => image.url) }
        : {}),
    };
  });
}

function DesktopEntry({ onClick }) {
  return (
    <button
      type="button"
      className="home-chat-entry home-chat-entry--desktop"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={`打开${AGENT_NAME}聊天`}
    >
      <span className="home-chat-entry-orb" aria-hidden="true">✦</span>
      <span className="home-chat-entry-copy">
        <strong>{AGENT_NAME}</strong>
        <span>随便聊聊，也能问高数</span>
      </span>
    </button>
  );
}

function MobileEntry({ onClick }) {
  return createPortal(
    <button
      type="button"
      className="home-chat-entry home-chat-entry--mobile"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={`打开${AGENT_NAME}聊天`}
    >
      <span className="home-chat-entry-orb" aria-hidden="true">✦</span>
      <span>{AGENT_NAME}</span>
    </button>,
    document.body,
  );
}

function ChatListIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 7.5h14M5 12h10M5 16.5h7" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m5 16.8-.8 3 3-.8L18.4 7.8l-2.2-2.2L5 16.8Z" />
      <path d="m14.9 6.9 2.2 2.2" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 8.2h10l-.7 10.3H7.7L7 8.2Z" />
      <path d="M5.8 8.2h12.4M9.2 8.2V5.6h5.6v2.6M10 11.5v4.3M14 11.5v4.3" />
    </svg>
  );
}

function Message({ message, onPreview }) {
  return (
    <div className={`home-chat-message home-chat-message--${message.role}`}>
      {message.role === "assistant" && (
        <span className="home-chat-message-avatar" aria-hidden="true">✦</span>
      )}
      <div className="home-chat-bubble">
        {message.images?.length > 0 && (
          <div className="home-chat-message-images">
            {message.images.map((image, index) => (
              image.url ? (
                <button
                  key={`${image.name}-${index}`}
                  type="button"
                  className="home-chat-image-thumb"
                  onClick={() => onPreview(image)}
                  aria-label={`查看大图：${image.name}`}
                >
                  <img src={image.url} alt={image.name} />
                </button>
              ) : (
                <div
                  key={`history-image-${index}`}
                  className="home-chat-image-placeholder"
                >
                  <span aria-hidden="true">▧</span>
                  <small>历史里的图片不再显示</small>
                </div>
              )
            ))}
          </div>
        )}
        {message.document && (
          <div className="home-chat-document-chip">
            <span aria-hidden="true">📄</span>
            <span>
              <strong>{message.document.name}</strong>
              <small>
                {message.document.chars.toLocaleString("zh-CN")} 字
                {message.document.truncated ? " · 已截断到 2 万字" : ""}
              </small>
            </span>
          </div>
        )}
        {!message.document && message.docName && (
          <div className="home-chat-document-chip home-chat-document-chip--history">
            <span aria-hidden="true">▤</span>
            <span>
              <strong>{message.docName}</strong>
              <small>历史里的文档内容已从本机记录中清理</small>
            </span>
          </div>
        )}
        {message.role === "assistant"
          ? <Markdown text={message.content} />
          : message.content && <span>{message.content}</span>}
      </div>
    </div>
  );
}

export default function HomeChat() {
  const nav = useNavigate();
  const { toast } = useApp() || {};
  const [open, setOpen] = useState(false);
  const [chatState, setChatState] = useState(loadChatState);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [renamingId, setRenamingId] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [images, setImages] = useState([]);
  const [documentAttachment, setDocumentAttachment] = useState(null);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [web, setWeb] = useState(() => getAiWeb());
  const thinkingControl = useAiThinking("home", sending, open);
  const inputRef = useRef(null);
  const messagesRef = useRef(null);
  const imageInputRef = useRef(null);
  const documentInputRef = useRef(null);
  const initialNoticeRef = useRef(chatState.notice);
  const storageErrorShownRef = useRef(false);
  const sessions = chatState.sessions;
  const activeSession = sessions.find((session) => session.id === chatState.activeId)
    || sessions[0];
  const activeSessionId = activeSession?.id || "";
  const messages = activeSession?.messages || [];

  useEffect(() => {
    if (!initialNoticeRef.current) return;
    toast?.(initialNoticeRef.current);
    initialNoticeRef.current = "";
  }, [toast]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(serializeSessions(sessions)));
      window.localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionId);
      storageErrorShownRef.current = false;
    } catch (error) {
      if (!storageErrorShownRef.current) {
        storageErrorShownRef.current = true;
        toast?.("本机存储空间不足，部分对话可能无法保存");
      }
    }
  }, [sessions, activeSessionId, toast]);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const previousRootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      if (sessionsOpen) setSessionsOpen(false);
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousRootOverflow;
    };
  }, [open, sessionsOpen]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (messagesRef.current) {
        messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, activeSessionId, messages, sending, error]);

  const resetComposer = () => {
    setInput("");
    setError("");
    setImages([]);
    setDocumentAttachment(null);
    setPreviewImage(null);
  };

  const openChat = () => {
    setError("");
    setSessionsOpen(false);
    setOpen(true);
  };

  const createNewSession = () => {
    if (sending) return;
    const nextSession = createSession();
    const merged = sortSessions([...chatState.sessions, nextSession]);
    const trimmed = merged.slice(0, MAX_SESSIONS);
    setChatState({
      sessions: trimmed,
      activeId: nextSession.id,
      notice: "",
    });
    resetComposer();
    setSessionsOpen(false);
    if (merged.length > MAX_SESSIONS) {
      toast?.(`对话已达 ${MAX_SESSIONS} 个上限，已自动删除最旧对话`);
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const switchSession = (id) => {
    if (sending || !id) return;
    setChatState((current) => ({ ...current, activeId: id, notice: "" }));
    resetComposer();
    setSessionsOpen(false);
    setRenamingId("");
  };

  const startRename = (session) => {
    setRenamingId(session.id);
    setRenameValue(session.title || NEW_SESSION_TITLE);
  };

  const finishRename = (id) => {
    const title = String(renameValue || "").replace(/\s+/g, " ").trim();
    if (title) {
      const now = Date.now();
      setChatState((current) => ({
        ...current,
        sessions: sortSessions(current.sessions.map((session) => (
          session.id === id ? { ...session, title, updatedAt: now } : session
        ))),
        notice: "",
      }));
    }
    setRenamingId("");
    setRenameValue("");
  };

  const deleteSession = (session) => {
    if (sending) return;
    const title = session.title || NEW_SESSION_TITLE;
    if (!window.confirm(`确定删除「${title}」？删除后不可恢复。`)) return;

    const remaining = sortSessions(
      chatState.sessions.filter((item) => item.id !== session.id),
    );
    const replacement = remaining.length ? remaining : [createSession()];
    const wasActive = session.id === activeSessionId;
    const nextActiveId = wasActive
      ? replacement[0].id
      : (replacement.some((item) => item.id === activeSessionId)
        ? activeSessionId
        : replacement[0].id);
    setChatState({
      sessions: replacement,
      activeId: nextActiveId,
      notice: "",
    });
    setRenamingId("");
    if (wasActive) resetComposer();
  };

  const goSettings = () => {
    setOpen(false);
    nav("/settings");
  };

  const toggleWeb = () => {
    const next = !web;
    setWeb(next);
    setAiWeb(next);
  };

  const chooseImages = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length || attachmentBusy) return;
    if (images.length + files.length > MAX_IMAGES) {
      setError(`一次最多发送 ${MAX_IMAGES} 张图片`);
      return;
    }
    setAttachmentBusy(true);
    setError("");
    try {
      const compressed = [];
      for (const file of files) {
        compressed.push(await compressImage(file));
      }
      setImages((current) => [...current, ...compressed].slice(0, MAX_IMAGES));
    } catch (e) {
      setError(e?.message || "图片处理失败，请换一张试试");
    } finally {
      setAttachmentBusy(false);
      inputRef.current?.focus();
    }
  };

  const chooseDocument = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || attachmentBusy) return;
    setAttachmentBusy(true);
    setError("");
    try {
      setDocumentAttachment(await extractDocument(file));
    } catch (e) {
      setError(e?.message || "文档读取失败，请换一份试试");
    } finally {
      setAttachmentBusy(false);
      inputRef.current?.focus();
    }
  };

  const send = async (rawText = input) => {
    const text = String(rawText || "").trim();
    if (
      !activeSessionId
      || (!text && images.length === 0 && !documentAttachment)
      || sending
      || attachmentBusy
    ) {
      return;
    }

    const llm = getLlm();
    if (!String(llm.key || "").trim()) {
      setError(`还没填 AI Key。去设置页填一下，就能和${AGENT_NAME}聊天了。`);
      return;
    }

    const fallbackText = documentAttachment
      ? (images.length ? "请看看我发的图片，再读一下这份文档。" : "请读一下这份文档。")
      : "请看看这张图片。";
    const userText = text || fallbackText;
    const next = keepRecentMessages([
      ...messages,
      {
        role: "user",
        content: userText,
        images,
        document: documentAttachment,
      },
    ]);
    const now = Date.now();
    setChatState((current) => ({
      ...current,
      sessions: sortSessions(current.sessions.map((session) => (
        session.id === activeSessionId
          ? {
            ...session,
            title: session.title === NEW_SESSION_TITLE
              ? titleFromText(userText)
              : session.title,
            updatedAt: now,
            messages: next,
          }
          : session
      ))),
      notice: "",
    }));
    resetComposer();
    setSending(true);
    try {
      const result = await api.aiChat(
        apiMessages(next.slice(-API_CONTEXT_MESSAGES)),
        llm.key,
        llm.base,
        llm.model,
        "",
        web,
        thinkingControl.active,
      );
      if (!result?.ok || !String(result.reply || "").trim()) {
        throw new Error(result?.message || "模型没有返回内容，请再发一次。");
      }
      const repliedAt = Date.now();
      setChatState((current) => ({
        ...current,
        sessions: sortSessions(current.sessions.map((session) => (
          session.id === activeSessionId
            ? {
              ...session,
              updatedAt: repliedAt,
              messages: keepRecentMessages([
                ...session.messages,
                { role: "assistant", content: String(result.reply).trim() },
              ]),
            }
            : session
        ))),
        notice: "",
      }));
    } catch (e) {
      setError(e?.message || "暂时没连上，请稍后再试。");
    } finally {
      setSending(false);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  return (
    <>
      <DesktopEntry onClick={openChat} />
      <MobileEntry onClick={openChat} />

      {open && createPortal(
        <div
          className="home-chat-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section
            className="home-chat-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="home-chat-title"
          >
            <header className="home-chat-header">
              <div className="home-chat-header-main">
                <button
                  type="button"
                  className="home-chat-sessions-toggle"
                  onClick={() => setSessionsOpen((current) => !current)}
                  aria-expanded={sessionsOpen}
                  aria-controls="home-chat-session-drawer"
                  title="对话列表"
                >
                  <ChatListIcon />
                  <span>对话</span>
                </button>
                <div className="home-chat-brand">
                  <span className="home-chat-avatar" aria-hidden="true">✦</span>
                  <div>
                    <h2 id="home-chat-title">{AGENT_NAME}</h2>
                    <p><span aria-hidden="true" />在线 · 随便聊，也能问数学</p>
                  </div>
                </div>
              </div>
              <div className="home-chat-header-actions">
                <button
                  type="button"
                  className="home-chat-close"
                  onClick={() => setOpen(false)}
                  aria-label="关闭聊天"
                >
                  ×
                </button>
              </div>
            </header>

            {sessionsOpen && (
              <>
                <button
                  type="button"
                  className="home-chat-drawer-scrim"
                  onClick={() => setSessionsOpen(false)}
                  aria-label="关闭对话列表"
                />
                <aside
                  id="home-chat-session-drawer"
                  className="home-chat-session-drawer"
                  aria-label="对话列表"
                >
                  <div className="home-chat-drawer-head">
                    <div>
                      <strong>对话</strong>
                      <span>{sessions.length} / {MAX_SESSIONS}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSessionsOpen(false)}
                      aria-label="关闭对话列表"
                    >
                      ×
                    </button>
                  </div>

                  <div className="home-chat-session-list">
                    {sessions.map((session) => {
                      const isActive = session.id === activeSessionId;
                      const isRenaming = session.id === renamingId;
                      return (
                        <div
                          className={`home-chat-session-row${isActive ? " is-active" : ""}`}
                          key={session.id}
                        >
                          {isRenaming ? (
                            <input
                              className="home-chat-session-rename"
                              value={renameValue}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onBlur={() => finishRename(session.id)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  finishRename(session.id);
                                }
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  setRenamingId("");
                                  setRenameValue("");
                                }
                              }}
                              maxLength={40}
                              aria-label="对话名称"
                              autoFocus
                            />
                          ) : (
                            <button
                              type="button"
                              className="home-chat-session-main"
                              onClick={() => switchSession(session.id)}
                              disabled={sending}
                              aria-current={isActive ? "page" : undefined}
                            >
                              <span title={session.title}>{session.title || NEW_SESSION_TITLE}</span>
                              <time dateTime={new Date(session.updatedAt).toISOString()}>
                                {relativeSessionTime(session.updatedAt)}
                              </time>
                            </button>
                          )}
                          <div className="home-chat-session-actions">
                            <button
                              type="button"
                              onClick={() => startRename(session)}
                              disabled={sending || isRenaming}
                              aria-label={`重命名「${session.title || NEW_SESSION_TITLE}」`}
                              title="重命名"
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteSession(session)}
                              disabled={sending}
                              aria-label={`删除「${session.title || NEW_SESSION_TITLE}」`}
                              title="删除"
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="home-chat-drawer-foot">
                    <button
                      type="button"
                      onClick={createNewSession}
                      disabled={sending}
                    >
                      <span aria-hidden="true">+</span>
                      新对话
                    </button>
                  </div>
                </aside>
              </>
            )}

            <div className="home-chat-context">
              <span>对话只保存在本机，不写入账号</span>
              <button
                type="button"
                className={`home-chat-web-switch${web ? " is-on" : ""}`}
                role="switch"
                aria-checked={web}
                aria-label="联网搜索开关"
                title={web ? "联网已开：可搜索网络公开信息" : "联网已关：只用模型已有知识"}
                onClick={toggleWeb}
                disabled={sending}
              >
                <span aria-hidden="true" />
                联网 {web ? "开" : "关"}
              </button>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }} title={thinkingControl.title}>
                <button
                  type="button"
                  className={`home-chat-web-switch${thinkingControl.active ? " is-on" : ""}`}
                  role="switch"
                  aria-checked={thinkingControl.active}
                  aria-label="深度思考开关"
                  title={thinkingControl.title}
                  onClick={thinkingControl.toggle}
                  disabled={thinkingControl.disabled}
                >
                  <span aria-hidden="true" />
                  {thinkingControl.label}
                </button>
                {thinkingControl.degraded && (
                  <small className="home-chat-thinking-degraded-note">深度思考可能需要更久</small>
                )}
              </span>
            </div>

            <div className="home-chat-messages" ref={messagesRef} aria-live="polite">
              <div className="home-chat-day">今天</div>
              <div className="home-chat-message home-chat-message--assistant">
                <span className="home-chat-message-avatar" aria-hidden="true">✦</span>
                <div className="home-chat-bubble">{WELCOME}</div>
              </div>

              {messages.map((message, index) => (
                <Message
                  key={`${message.role}-${index}`}
                  message={message}
                  onPreview={setPreviewImage}
                />
              ))}

              {messages.length === 0 && (
                <div className="home-chat-suggestions" aria-label="话题建议">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setInput(suggestion);
                        inputRef.current?.focus();
                      }}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}

              {sending && (
                <div className="home-chat-message home-chat-message--assistant">
                  <span className="home-chat-message-avatar" aria-hidden="true">✦</span>
                  <div className="home-chat-typing" role="status">
                    <span /><span /><span />
                    <em>正在回复…</em>
                  </div>
                </div>
              )}

              {error && (
                <div className="home-chat-error" role="alert">
                  <span>{error}</span>
                  {error.includes("AI Key") && (
                    <button type="button" onClick={goSettings}>去设置</button>
                  )}
                </div>
              )}
            </div>

            <form
              className="home-chat-composer"
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <input
                ref={imageInputRef}
                className="home-chat-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                onChange={chooseImages}
                aria-label="选择图片"
              />
              <input
                ref={documentInputRef}
                className="home-chat-file-input"
                type="file"
                accept=".pdf,.docx,.txt,.md"
                onChange={chooseDocument}
                aria-label="选择文档"
              />
              {(images.length > 0 || documentAttachment || attachmentBusy) && (
                <div className="home-chat-pending" aria-live="polite">
                  {images.map((image, index) => (
                    <div className="home-chat-pending-image" key={`${image.name}-${index}`}>
                      <img src={image.url} alt={image.name} />
                      <button
                        type="button"
                        onClick={() => setImages((current) => (
                          current.filter((_, imageIndex) => imageIndex !== index)
                        ))}
                        aria-label={`移除图片 ${image.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {documentAttachment && (
                    <div className="home-chat-pending-document">
                      <span aria-hidden="true">📄</span>
                      <span>
                        <strong>{documentAttachment.name}</strong>
                        <small>
                          {documentAttachment.chars.toLocaleString("zh-CN")} 字
                          {documentAttachment.truncated ? " · 已截断" : ""}
                        </small>
                      </span>
                      <button
                        type="button"
                        onClick={() => setDocumentAttachment(null)}
                        aria-label={`移除文档 ${documentAttachment.name}`}
                      >
                        ×
                      </button>
                    </div>
                  )}
                  {attachmentBusy && (
                    <span className="home-chat-attachment-status" role="status">
                      正在读取附件…
                    </span>
                  )}
                </div>
              )}
              <div className="home-chat-attach-actions">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  disabled={sending || attachmentBusy || images.length >= MAX_IMAGES}
                  title={`选择图片（最多 ${MAX_IMAGES} 张，自动压缩到最长边 1280）`}
                  aria-label="选择图片"
                >
                  <span aria-hidden="true">📎</span>
                  图片
                </button>
                <button
                  type="button"
                  onClick={() => documentInputRef.current?.click()}
                  disabled={sending || attachmentBusy}
                  title="选择 PDF、DOCX、TXT 或 Markdown，提取文字后发送"
                  aria-label="选择文档"
                >
                  <span aria-hidden="true">📄</span>
                  文档
                </button>
              </div>
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                maxLength={4000}
                placeholder="想聊点什么？也可以发一道数学题"
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onKeyDown}
                aria-label="聊天内容"
              />
              <button
                type="submit"
                disabled={
                  sending
                  || attachmentBusy
                  || (!input.trim() && images.length === 0 && !documentAttachment)
                }
              >
                {sending ? "回复中" : "发送"}
              </button>
              <span className="home-chat-composer-hint">
                Enter 发送 · Shift + Enter 换行 · 图片只在本页内存中处理
              </span>
            </form>

            {previewImage && (
              <div
                className="home-chat-image-lightbox"
                role="dialog"
                aria-modal="true"
                aria-label="图片大图"
                onClick={() => setPreviewImage(null)}
              >
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  aria-label="关闭大图"
                >
                  ×
                </button>
                <img src={previewImage.url} alt={previewImage.name} />
              </div>
            )}
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}

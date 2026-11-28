import React, { useEffect, useState } from "react";
import * as api from "../lib/api";
import { useApp } from "../App";

export default function FavoriteButton({
  questionId, initialFavorited = false, className = "",
}) {
  const { user, toast } = useApp();
  const [favorited, setFavorited] = useState(!!initialFavorited);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFavorited(!!initialFavorited);
  }, [initialFavorited, questionId]);

  const toggle = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!user) {
      toast("先登录再收藏");
      return;
    }
    if (busy) return;

    const next = !favorited;
    setBusy(true);
    try {
      const result = next
        ? await api.addFavorite(questionId, user.user_id)
        : await api.removeFavorite(questionId, user.user_id);
      setFavorited(!!result.favorited);
      toast(next ? "已收藏" : "已取消收藏");
    } catch (error) {
      toast(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={`favorite-star ${favorited ? "is-on" : ""} ${className}`.trim()}
      aria-label={favorited ? "取消收藏" : "收藏题目"}
      aria-pressed={favorited}
      title={favorited ? "取消收藏" : "收藏"}
      disabled={busy}
      onClick={toggle}
    >
      <span aria-hidden="true">{favorited ? "★" : "☆"}</span>
    </button>
  );
}

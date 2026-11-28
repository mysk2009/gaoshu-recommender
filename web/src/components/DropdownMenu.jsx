import React, { useEffect, useRef, useState } from "react";

export default function DropdownMenu({
  label,
  ariaLabel,
  items,
  className = "",
  triggerClassName = "btn btn-sm",
  menuClassName = "",
  disabled = false,
  stopPropagation = false,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const focusFirstRef = useRef(false);

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  useEffect(() => {
    if (!open) return undefined;

    if (focusFirstRef.current) {
      focusFirstRef.current = false;
      window.requestAnimationFrame(() => {
        menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
      });
    }

    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  const openMenu = (focusFirst = false) => {
    if (disabled) return;
    focusFirstRef.current = focusFirst;
    setOpen(true);
  };

  const focusItem = (offset) => {
    const nodes = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
    if (!nodes.length) return;
    const current = nodes.indexOf(document.activeElement);
    const next = current < 0 ? 0 : (current + offset + nodes.length) % nodes.length;
    nodes[next].focus();
  };

  const onMenuKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusItem(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      const nodes = menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [];
      nodes[nodes.length - 1]?.focus();
    } else if (event.key === "Tab") {
      close();
    }
  };

  return (
    <span
      ref={rootRef}
      className={`dropdown ${className}`.trim()}
      onClick={stopPropagation ? (event) => event.stopPropagation() : undefined}
      onKeyDown={stopPropagation ? (event) => event.stopPropagation() : undefined}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`${triggerClassName} dropdown-trigger ${open ? "is-open" : ""}`.trim()}
        aria-label={ariaLabel || label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) close();
          else openMenu(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            close(true);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            openMenu(true);
          }
        }}
      >
        {label}
      </button>
      {open && (
        <span
          ref={menuRef}
          className={`dropdown-menu ${menuClassName}`.trim()}
          role="menu"
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.key || item.label}
              type="button"
              role="menuitem"
              className={`dropdown-item ${item.danger ? "is-danger" : ""}`.trim()}
              disabled={item.disabled}
              onClick={() => {
                close();
                item.onSelect?.();
              }}
            >
              {item.label}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

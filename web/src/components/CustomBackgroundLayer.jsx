import React, { useEffect, useState } from "react";

export default function CustomBackgroundLayer({ settings }) {
  const images = settings?.images || [];
  const enabled = Boolean(settings?.enabled && images.length);
  const activeIndex = Math.max(0, images.findIndex((image) => image.id === settings?.activeId));
  const signature = images.map((image) => `${image.id}:${image.url}`).join("|");
  const [frame, setFrame] = useState(() => ({
    active: 0,
    index: activeIndex,
    slots: [images[activeIndex] || null, images[activeIndex] || null],
  }));

  useEffect(() => {
    setFrame({
      active: 0,
      index: activeIndex,
      slots: [images[activeIndex] || null, images[activeIndex] || null],
    });
  }, [signature, activeIndex]);

  useEffect(() => {
    if (!enabled || images.length < 2) return undefined;
    const delay = Math.max(1, Number(settings.intervalMinutes) || 10) * 60 * 1000;
    const timer = window.setInterval(() => {
      setFrame((current) => {
        const active = current.active === 0 ? 1 : 0;
        const index = (current.index + 1) % images.length;
        const slots = current.slots.slice();
        slots[active] = images[index];
        return { active, index, slots };
      });
    }, delay);
    return () => window.clearInterval(timer);
  }, [enabled, signature, settings?.intervalMinutes]);

  if (!enabled) return null;
  return (
    <div className="custom-background-layer" aria-hidden="true" data-custom-background>
      {frame.slots.map((image, slot) => (
        <div
          key={slot}
          className={`custom-background-image${frame.active === slot ? " is-active" : ""}`}
          data-background-id={image?.id || ""}
          style={image ? { backgroundImage: `url("${image.url}")` } : undefined}
        />
      ))}
      <div className="custom-background-scrim" />
    </div>
  );
}

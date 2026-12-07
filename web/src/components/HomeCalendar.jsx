import React, { useEffect, useState } from "react";
import { getCalendarSnapshot } from "../lib/calendar";

export default function HomeCalendar() {
  const [snapshot, setSnapshot] = useState(() => getCalendarSnapshot());

  useEffect(() => {
    const update = () => setSnapshot(getCalendarSnapshot());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <aside className="home-calendar" aria-label="日期、时间和节气">
      <time className="home-calendar-clock" dateTime={snapshot.clock}>{snapshot.clock}</time>
      <span className="home-calendar-date">{snapshot.dateText}</span>
      <span className="home-calendar-term">
        {snapshot.termText}
        <span className="home-calendar-season">{snapshot.seasonHint}</span>
      </span>
    </aside>
  );
}

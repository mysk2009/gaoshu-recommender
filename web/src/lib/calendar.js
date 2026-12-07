const SOLAR_TERMS = [
  { name: "小寒", month: 1, c: 5.4055 },
  { name: "大寒", month: 1, c: 20.12 },
  { name: "立春", month: 2, c: 3.87 },
  { name: "雨水", month: 2, c: 18.73 },
  { name: "惊蛰", month: 3, c: 5.63 },
  { name: "春分", month: 3, c: 20.646 },
  { name: "清明", month: 4, c: 4.81 },
  { name: "谷雨", month: 4, c: 20.1 },
  { name: "立夏", month: 5, c: 5.52 },
  { name: "小满", month: 5, c: 21.04 },
  { name: "芒种", month: 6, c: 5.678 },
  { name: "夏至", month: 6, c: 21.37 },
  { name: "小暑", month: 7, c: 7.108 },
  { name: "大暑", month: 7, c: 22.83 },
  { name: "立秋", month: 8, c: 7.5 },
  { name: "处暑", month: 8, c: 23.13 },
  { name: "白露", month: 9, c: 7.646 },
  { name: "秋分", month: 9, c: 23.042 },
  { name: "寒露", month: 10, c: 8.318 },
  { name: "霜降", month: 10, c: 23.438 },
  { name: "立冬", month: 11, c: 7.438 },
  { name: "小雪", month: 11, c: 22.36 },
  { name: "大雪", month: 12, c: 7.18 },
  { name: "冬至", month: 12, c: 21.94 },
];

const SEASON_BY_TERM = {
  立春: "春",
  立夏: "夏",
  立秋: "秋",
  立冬: "冬",
};

const SEASON_HINT = {
  春: "万物生发",
  夏: "暑气正盛",
  秋: "清风渐起",
  冬: "天干物燥",
};

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

// 21 世纪寿星公式：日期误差通常在一天以内，不依赖网络或外部数据。
function solarTermDay(year, term) {
  const shortYear = year % 100;
  const leapTerms = Math.floor((shortYear - 1) / 4);
  const day = Math.floor(shortYear * 0.2422 + term.c) - leapTerms;
  return Math.max(1, Math.min(daysInMonth(year, term.month), day));
}

export function solarTermsForYear(year) {
  return SOLAR_TERMS.map((term) => {
    const day = solarTermDay(year, term);
    return {
      name: term.name,
      month: term.month,
      day,
      date: new Date(year, term.month - 1, day),
    };
  });
}

export function getSeason(date = new Date()) {
  const today = startOfLocalDay(date);
  const year = today.getFullYear();
  const seasonStarts = [year - 1, year, year + 1]
    .flatMap(solarTermsForYear)
    .filter((term) => SEASON_BY_TERM[term.name] && term.date <= today)
    .sort((a, b) => b.date - a.date);
  return SEASON_BY_TERM[seasonStarts[0]?.name] || "冬";
}

export function getCurrentSolarTerm(date = new Date()) {
  const today = startOfLocalDay(date);
  const year = today.getFullYear();
  const terms = [year - 1, year, year + 1].flatMap(solarTermsForYear);
  const current = terms
    .filter((term) => term.date <= today)
    .sort((a, b) => b.date - a.date)[0] || terms[0];
  const next = terms
    .filter((term) => term.date > today)
    .sort((a, b) => a.date - b.date)[0] || null;
  return {
    ...current,
    isToday: current.date.getTime() === today.getTime(),
    next,
  };
}

export function formatChineseDate(date = new Date()) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`;
}

export function formatClock(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getCalendarSnapshot(now = new Date()) {
  const date = startOfLocalDay(now);
  const term = getCurrentSolarTerm(date);
  const season = getSeason(date);
  return {
    clock: formatClock(now),
    dateText: formatChineseDate(date),
    termName: term.name,
    termText: term.isToday ? `今日 ${term.name}` : `节气 ${term.name}`,
    season,
    seasonHint: `${season} · ${SEASON_HINT[season]}`,
  };
}

export function formatSource(source) {
  const text = String(source || "").trim();
  if (!text) return "";

  if (/全国大学生数学竞赛|大学生数学竞赛/.test(text)) {
    return "全国大学生数学竞赛真题";
  }

  const examType = text.match(/(?:考研|硕士研究生招生考试).*?数学\s*[（(]?\s*([一二三])\s*[）)]?/);
  if (examType) return `考研数学（${examType[1]}）真题`;
  if (/考研|硕士研究生招生考试/.test(text)) return "考研数学真题";

  if (/同济大学.*《高等数学》|《高等数学》.*同济大学/.test(text)) {
    return "同济大学《高等数学》教材习题";
  }

  return text;
}

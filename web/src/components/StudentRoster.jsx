import React, { useEffect, useRef, useState } from "react";
import * as api from "../lib/api";

const ROSTER_PAGE_SIZE = 10;

const ROSTER_STATUS = {
  ok: { label: "可导入", className: "is-ok" },
  auto_no: { label: "自动生成学号", className: "is-auto" },
  warn_same_name: { label: "重名提醒", className: "is-warn" },
  dup_in_file: { label: "学号重复", className: "is-dup" },
  dup_in_db: { label: "与库内重复", className: "is-db" },
  skipped: { label: "已跳过", className: "is-skip" },
  invalid: { label: "格式不对", className: "is-bad" },
};

function rosterStatus(row) {
  if (row.status !== "invalid") {
    return ROSTER_STATUS[row.status] || { label: "待确认", className: "is-dup" };
  }
  if ((row.reason || "").includes("学号为空")) {
    return { label: "学号为空", className: "is-bad" };
  }
  if ((row.reason || "").includes("姓名为空")) {
    return { label: "姓名为空", className: "is-bad" };
  }
  return ROSTER_STATUS.invalid;
}

function previewSummary(rows, skippedLines) {
  const summary = {
    total: rows.length, ok: 0, auto_no: 0, dup_in_file: 0,
    dup_in_db: 0, invalid: 0, skipped: 0,
  };
  rows.forEach((row) => {
    if (skippedLines.has(row.line)) {
      summary.skipped += 1;
    } else if (["ok", "auto_no", "warn_same_name", "dup_in_db"].includes(row.status)) {
      summary.ok += 1;
      if (row.status === "auto_no") summary.auto_no += 1;
      if (row.status === "dup_in_db") summary.dup_in_db += 1;
    } else if (row.status === "dup_in_file") {
      summary.dup_in_file += 1;
    } else {
      summary.invalid += 1;
    }
  });
  return summary;
}

const PASTE_ADDABLE = new Set(["ok", "auto_no", "warn_same_name"]);
const PASTE_DUPLICATE = new Set(["dup_in_file", "dup_in_db"]);

function splitPasteLine(line) {
  const text = line.trim();
  const comma = text.match(/^([^,，\s]*)[,，]\s*(.*)$/);
  if (comma) {
    return { student_no: comma[1].trim(), real_name: comma[2].trim() };
  }
  const whitespace = text.match(/^(\S+)\s+(.+)$/);
  if (whitespace) {
    return { student_no: whitespace[1].trim(), real_name: whitespace[2].trim() };
  }
  return { student_no: text, real_name: "" };
}

function pasteSummary(rows) {
  const summary = { total: rows.length, addable: 0, duplicates: 0, invalid: 0 };
  rows.forEach((row) => {
    if (PASTE_ADDABLE.has(row.status)) summary.addable += 1;
    else if (PASTE_DUPLICATE.has(row.status)) summary.duplicates += 1;
    else summary.invalid += 1;
  });
  return summary;
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export default function StudentRoster({
  classes, cur, user, onClassChange, handleAuthError, toast, onChanged,
}) {
  const fileRef = useRef(null);
  const selectAllRef = useRef(null);
  const parseSeq = useRef(0);
  const prefixTimer = useRef(null);
  const pasteSeq = useRef(0);
  const pasteTimer = useRef(null);
  const [roster, setRoster] = useState(null);
  const [loadErr, setLoadErr] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [errorTemplateHint, setErrorTemplateHint] = useState(false);
  const [retryAction, setRetryAction] = useState(null);
  const [preview, setPreview] = useState(null);
  const [lastFile, setLastFile] = useState(null);
  const [mapping, setMapping] = useState({
    student_no_col: "", real_name_col: "", auto_generate_no: true, auto_no_prefix: "",
  });
  const [skippedLines, setSkippedLines] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(ROSTER_PAGE_SIZE);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState("");
  const [manualNo, setManualNo] = useState("");
  const [manualName, setManualName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [selectedNos, setSelectedNos] = useState(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pastePreview, setPastePreview] = useState(null);
  const [pasteParsing, setPasteParsing] = useState(false);
  const [pasteImporting, setPasteImporting] = useState(false);
  const [pasteError, setPasteError] = useState("");
  const [formatOpen, setFormatOpen] = useState(false);
  const [loadTick, setLoadTick] = useState(0);

  const clearPrefixTimer = () => {
    if (prefixTimer.current) {
      window.clearTimeout(prefixTimer.current);
      prefixTimer.current = null;
    }
  };

  useEffect(() => () => {
    clearPrefixTimer();
    if (pasteTimer.current) window.clearTimeout(pasteTimer.current);
  }, []);

  useEffect(() => {
    clearPrefixTimer();
    if (pasteTimer.current) {
      window.clearTimeout(pasteTimer.current);
      pasteTimer.current = null;
    }
    parseSeq.current += 1;
    pasteSeq.current += 1;
    setPreview(null);
    setLastFile(null);
    setSkippedLines(new Set());
    setMapping({
      student_no_col: "", real_name_col: "", auto_generate_no: true,
      auto_no_prefix: cur || "",
    });
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    setSearch("");
    setEditing(null);
    setSelectedNos(new Set());
    setPasteOpen(false);
    setPasteText("");
    setPastePreview(null);
    setPasteParsing(false);
    setPasteError("");
  }, [cur]);

  useEffect(() => {
    if (!cur || !user) {
      setRoster(null);
      setLoadErr("");
      return undefined;
    }
    let alive = true;
    setRoster(null);
    setLoadErr("");
    api.teacherRoster(cur, user.token).then((rows) => {
      if (alive) setRoster(rows);
    }).catch((e) => {
      if (!alive) return;
      if (!handleAuthError(e)) setLoadErr(e.message || "名单读取失败");
    });
    return () => { alive = false; };
  }, [cur, user, loadTick]);

  useEffect(() => {
    setVisibleCount(ROSTER_PAGE_SIZE);
  }, [roster]);

  useEffect(() => {
    if (!roster) return;
    const available = new Set(roster.map((row) => row.student_no));
    setSelectedNos((current) => {
      const next = new Set(
        Array.from(current).filter((studentNo) => available.has(studentNo)),
      );
      if (next.size === current.size) return current;
      return next;
    });
  }, [roster]);

  const showActionError = (e, retry, templateHint = false) => {
    if (handleAuthError(e)) return;
    setActionErr(e.message || "请求失败，请重试");
    setErrorTemplateHint(templateHint);
    setRetryAction(() => retry);
  };

  const clearPreview = () => {
    clearPrefixTimer();
    parseSeq.current += 1;
    setPreview(null);
    setLastFile(null);
    setSkippedLines(new Set());
    setParsing(false);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
  };

  const doParse = async (file, options = null) => {
    if (!file || !cur) return;
    const seq = parseSeq.current + 1;
    parseSeq.current = seq;
    setLastFile(file);
    setPreview(null);
    setSkippedLines(new Set());
    setParsing(true);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    try {
      const result = await api.teacherRosterParse(
        file, cur, user.token, options || {},
      );
      if (parseSeq.current !== seq) return;
      setPreview(result);
      setMapping({
        student_no_col: result.student_no_col ?? result.mapping?.student_no_col ?? "",
        real_name_col: result.real_name_col ?? result.mapping?.real_name_col ?? "",
        auto_generate_no: result.mapping?.auto_generate_no !== false,
        auto_no_prefix: result.mapping?.auto_no_prefix || cur,
      });
    } catch (e) {
      if (parseSeq.current !== seq) return;
      showActionError(e, () => doParse(file, options), true);
    } finally {
      if (parseSeq.current === seq) setParsing(false);
    }
  };

  const reparse = (overrides) => {
    if (!lastFile) return;
    clearPrefixTimer();
    const next = { ...mapping, ...overrides };
    setMapping(next);
    doParse(lastFile, next);
  };

  const updatePrefix = (value) => {
    const autoNoPrefix = value.toUpperCase();
    const next = { ...mapping, auto_no_prefix: autoNoPrefix };
    setMapping(next);
    clearPrefixTimer();
    if (!lastFile || !next.auto_generate_no) return;
    prefixTimer.current = window.setTimeout(() => {
      prefixTimer.current = null;
      doParse(lastFile, next);
    }, 350);
  };

  const downloadTemplate = async (format = "csv") => {
    try {
      const blob = await api.teacherRosterTemplate(user.token, format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `roster_template.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      showActionError(e, () => downloadTemplate(format));
    }
  };

  const doImport = async () => {
    if (!preview?.token_from_parse || !cur) return;
    setImporting(true);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    try {
      const result = await api.teacherRosterImport(
        cur, preview.token_from_parse, user.token, Array.from(skippedLines),
      );
      toast(`新增 ${result.added}、更新 ${result.updated}、跳过 ${result.skipped}`);
      clearPreview();
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      showActionError(e, doImport);
    } finally {
      setImporting(false);
    }
  };

  const doAdd = async (event) => {
    event.preventDefault();
    if (!manualNo.trim() || !manualName.trim()) {
      setActionErr("请填写学号和姓名");
      setErrorTemplateHint(false);
      setRetryAction(null);
      return;
    }
    setAdding(true);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    try {
      await api.teacherRosterAdd(
        cur, manualNo.trim(), manualName.trim(), user.token,
      );
      setManualNo("");
      setManualName("");
      toast("已添加学生");
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      showActionError(e, doAdd);
    } finally {
      setAdding(false);
    }
  };

  const parsePasteText = async (text) => {
    if (!cur || !user) return;
    const seq = pasteSeq.current + 1;
    pasteSeq.current = seq;
    setPastePreview(null);
    setPasteError("");
    const sourceLines = text
      .split(/\r?\n/)
      .map((line, index) => ({ line: index + 1, text: line.trim() }))
      .filter((item) => item.text);
    if (sourceLines.length === 0) {
      setPasteParsing(false);
      return;
    }

    setPasteParsing(true);
    const csv = [
      "学号,姓名",
      ...sourceLines.map(({ text: line }) => {
        const entry = splitPasteLine(line);
        return `${csvCell(entry.student_no)},${csvCell(entry.real_name)}`;
      }),
    ].join("\n");
    const file = new File([csv], "paste-roster.txt", { type: "text/plain" });
    try {
      const result = await api.teacherRosterParse(
        file, cur, user.token, {
          student_no_col: "学号",
          real_name_col: "姓名",
          auto_generate_no: false,
          auto_no_prefix: cur,
        },
      );
      if (pasteSeq.current !== seq) return;
      const rows = result.rows.map((row, index) => ({
        ...row,
        source_line: sourceLines[index]?.line ?? index + 1,
        import_line: row.line,
      }));
      setPastePreview({
        rows,
        summary: pasteSummary(rows),
        token_from_parse: result.token_from_parse,
      });
    } catch (e) {
      if (pasteSeq.current !== seq) return;
      if (!handleAuthError(e)) {
        setPasteError(e.message || "批量粘贴预览失败，请重试");
      }
    } finally {
      if (pasteSeq.current === seq) setPasteParsing(false);
    }
  };

  const updatePasteText = (value) => {
    setPasteText(value);
    setPastePreview(null);
    setPasteError("");
    if (pasteTimer.current) window.clearTimeout(pasteTimer.current);
    if (!value.trim()) {
      pasteSeq.current += 1;
      setPasteParsing(false);
      pasteTimer.current = null;
      return;
    }
    setPasteParsing(true);
    pasteTimer.current = window.setTimeout(() => {
      pasteTimer.current = null;
      parsePasteText(value);
    }, 350);
  };

  const doPasteImport = async () => {
    if (!cur || !pastePreview?.token_from_parse) return;
    setPasteImporting(true);
    setPasteError("");
    const skipped = pastePreview.rows
      .filter((row) => !PASTE_ADDABLE.has(row.status))
      .map((row) => row.import_line);
    try {
      const result = await api.teacherRosterImport(
        cur, pastePreview.token_from_parse, user.token, skipped,
      );
      toast(`已添加 ${result.added} 人`);
      setPasteOpen(false);
      setPasteText("");
      setPastePreview(null);
      pasteSeq.current += 1;
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      if (!handleAuthError(e)) {
        setPasteError(e.message || "批量添加失败，请重试");
      }
    } finally {
      setPasteImporting(false);
    }
  };

  const beginEdit = (row) => {
    setEditing({
      original: row.student_no,
      student_no: row.student_no,
      real_name: row.real_name,
    });
    setActionErr("");
    setErrorTemplateHint(false);
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSavingEdit(true);
    setActionErr("");
    setErrorTemplateHint(false);
    try {
      await api.teacherRosterUpdate(
        editing.original, cur, editing.student_no.trim(),
        editing.real_name.trim(), user.token,
      );
      setEditing(null);
      setSelectedNos(new Set());
      toast("学生信息已更新");
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      showActionError(e, saveEdit);
    } finally {
      setSavingEdit(false);
    }
  };

  const doDelete = async (studentNo, confirmFirst = true) => {
    if (confirmFirst && !window.confirm(`确定从名单中删除学号 ${studentNo}？`)) return;
    setDeleting(studentNo);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    try {
      await api.teacherRosterDelete(studentNo, cur, user.token);
      toast("已从名单删除");
      setRoster((current) => (
        current ? current.filter((row) => row.student_no !== studentNo) : current
      ));
      setSelectedNos((current) => {
        const next = new Set(current);
        next.delete(studentNo);
        return next;
      });
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      showActionError(e, () => doDelete(studentNo, false));
    } finally {
      setDeleting("");
    }
  };

  const doBulkDelete = async (confirmFirst = true) => {
    const studentNos = Array.from(selectedNos);
    if (studentNos.length === 0) return;
    if (confirmFirst && !window.confirm(
      `将从本班名单删除 ${studentNos.length} 人，不可撤销。确定继续？`,
    )) return;
    setBulkDeleting(true);
    setActionErr("");
    setErrorTemplateHint(false);
    setRetryAction(null);
    try {
      const result = await api.teacherRosterBulkDelete(
        cur, studentNos, user.token,
      );
      const deleted = new Set(studentNos);
      setRoster((current) => (
        current ? current.filter((row) => !deleted.has(row.student_no)) : current
      ));
      setSelectedNos(new Set());
      toast(`已删除 ${result.deleted} 人`);
      setLoadTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      showActionError(e, () => doBulkDelete(false));
    } finally {
      setBulkDeleting(false);
    }
  };

  const toggleSkip = (line) => {
    setSkippedLines((current) => {
      const next = new Set(current);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  };

  const summary = preview ? previewSummary(preview.rows, skippedLines) : null;
  const duplicateCount = summary ? summary.dup_in_file + summary.dup_in_db : 0;
  const importableCount = summary ? summary.ok : 0;
  const needle = search.trim().toLowerCase();
  const filtered = (roster || []).filter((row) => (
    !needle
    || row.student_no.toLowerCase().includes(needle)
    || row.real_name.toLowerCase().includes(needle)
  ));
  const visibleRows = filtered.slice(0, visibleCount);
  const hasMoreRows = visibleRows.length < filtered.length;
  const visibleSelectedCount = visibleRows.filter(
    (row) => selectedNos.has(row.student_no),
  ).length;
  const allVisibleSelected = visibleRows.length > 0
    && visibleSelectedCount === visibleRows.length;

  useEffect(() => {
    if (!selectAllRef.current) return;
    selectAllRef.current.indeterminate = visibleSelectedCount > 0
      && !allVisibleSelected;
  }, [visibleSelectedCount, allVisibleSelected]);

  const toggleSelected = (studentNo) => {
    setSelectedNos((current) => {
      const next = new Set(current);
      if (next.has(studentNo)) next.delete(studentNo);
      else next.add(studentNo);
      return next;
    });
  };

  const toggleSelectVisible = () => {
    setSelectedNos((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        visibleRows.forEach((row) => next.delete(row.student_no));
      } else {
        visibleRows.forEach((row) => next.add(row.student_no));
      }
      return next;
    });
  };

  return (
    <section className="roster-section" aria-labelledby="roster-title">
      <div className="rule" style={{ margin: "0 0 24px" }} />
      <div className="roster-heading">
        <div>
          <div className="roster-title-line">
            <div
              className="side-title"
              id="roster-title"
              role="button"
              tabIndex={0}
              aria-expanded={sectionOpen}
              style={{ margin: 0, display: "inline-flex", alignItems: "center", cursor: "pointer", userSelect: "none" }}
              onClick={() => setSectionOpen((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSectionOpen((v) => !v);
                }
              }}
            >
              学生名单
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={sectionOpen}
              aria-controls="roster-body"
              onClick={() => setSectionOpen((v) => !v)}
            >
              {sectionOpen ? "收起名单" : "展开名单"}
            </button>
          </div>
          <div className="dim xs" style={{ marginTop: 4 }}>拖入 Excel 或 CSV，先预览，再确认入库。</div>
        </div>
        <div className="roster-toolbar">
          <select
            className="select roster-class-select"
            value={cur || ""}
            onChange={(e) => onClassChange(e.target.value)}
            disabled={(classes || []).length === 0}
            aria-label="名单班级"
          >
            {(classes || []).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
          <span className="sm num">共 {roster === null ? "—" : roster.length} 人</span>
          <button type="button" className="btn btn-sm btn-quiet"
            onClick={() => setLoadTick((n) => n + 1)} disabled={!cur}>
            刷新
          </button>
        </div>
      </div>

      <div className="roster-body" id="roster-body" hidden={!sectionOpen}>
      <div
        className={`roster-format${formatOpen ? " is-open" : ""}`}
        data-roster-standard-format
      >
        <button
          type="button"
          className="roster-format-toggle"
          aria-expanded={formatOpen}
          aria-controls="roster-format-panel"
          onClick={() => setFormatOpen((open) => !open)}
        >
          <span>标准格式与模板</span>
          <span className="roster-format-toggle-meta">
            <span className="xs">支持 CSV / Excel</span>
            <span className="roster-format-chevron" aria-hidden="true">▸</span>
          </span>
        </button>
        {formatOpen && (
          <div className="roster-format-panel" id="roster-format-panel">
            <div className="roster-format-copy">
              <strong>标准格式：第一行是表头「学号, 姓名」，其余每行一个学生。</strong>{" "}
              没有学号列也能导，系统会按班级前缀自动编号。
            </div>
            <div className="roster-format-cards">
              <section className="roster-format-card" aria-labelledby="roster-csv-example">
                <div className="roster-format-card-title" id="roster-csv-example">CSV 范例</div>
                <pre className="roster-format-code">{"学号,姓名\n202601001,张小明\n202601002,李小红"}</pre>
                <p>逗号分隔，UTF-8，第一行是表头</p>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-template-format="csv"
                  onClick={() => downloadTemplate("csv")}
                >
                  下载 CSV 模板
                </button>
              </section>
              <section className="roster-format-card" aria-labelledby="roster-xlsx-example">
                <div className="roster-format-card-title" id="roster-xlsx-example">Excel 范例</div>
                <table className="roster-format-preview">
                  <thead>
                    <tr><th>学号</th><th>姓名</th></tr>
                  </thead>
                  <tbody>
                    <tr><td>202601001</td><td>张小明</td></tr>
                    <tr><td>202601002</td><td>李小红</td></tr>
                  </tbody>
                </table>
                <p>.xlsx，第一行是表头，其余每行一个学生</p>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-template-format="xlsx"
                  onClick={() => downloadTemplate("xlsx")}
                >
                  下载 Excel 模板
                </button>
              </section>
            </div>
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,.xlsx,.xlsm,.txt"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) doParse(file);
        }}
      />
      <div
        className={`roster-drop ${dragging ? "is-over" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => !parsing && cur && fileRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !parsing && cur) {
            e.preventDefault();
            fileRef.current?.click();
          }
        }}
        onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) doParse(file);
        }}
      >
        <strong>{parsing ? "正在识别…" : "把学生名单拖到这里"}</strong>
        <span className="sm dim">或点选文件 · 支持 .csv / .xlsx / .xlsm / .txt</span>
        {lastFile && <span className="xs dim">{lastFile.name}</span>}
      </div>

      {loadErr && (
        <div className="notice roster-error" role="alert">
          {loadErr}
          <button type="button" className="btn btn-sm" onClick={() => setLoadTick((n) => n + 1)}>重试</button>
        </div>
      )}
      {actionErr && (
        <div className="notice roster-error" role="alert">
          <span>
            {actionErr}
            {errorTemplateHint && (
              <button type="button" className="roster-template-link"
                onClick={() => setFormatOpen(true)}>看看标准格式 →</button>
            )}
          </span>
          <span className="roster-error-actions">
            {retryAction && <button type="button" className="btn btn-sm" onClick={retryAction}>重试</button>}
            {(preview || lastFile) && (
              <button type="button" className="btn btn-sm btn-quiet" onClick={clearPreview}>取消</button>
            )}
          </span>
        </div>
      )}

      {preview && summary && (
        <div className="roster-preview">
          <div className="roster-mapping">
            <label>
              <span>学号列</span>
              <select className="select" value={mapping.student_no_col}
                onChange={(e) => reparse({
                  student_no_col: e.target.value,
                  auto_generate_no: e.target.value ? mapping.auto_generate_no : true,
                })}>
                <option value="">不使用学号列（自动生成）</option>
                {(preview.headers || []).map((header) => (
                  <option key={header} value={header}>{header}</option>
                ))}
              </select>
            </label>
            <label>
              <span>姓名列</span>
              <select className="select" value={mapping.real_name_col}
                onChange={(e) => reparse({ real_name_col: e.target.value })}>
                {(preview.headers || []).map((header) => (
                  <option key={header} value={header}>{header}</option>
                ))}
              </select>
            </label>
            <label className="roster-auto-toggle">
              <input type="checkbox" checked={mapping.auto_generate_no}
                onChange={(e) => reparse({ auto_generate_no: e.target.checked })} />
              <span>文件里没有学号 → 自动生成</span>
            </label>
            <label className="roster-auto-prefix">
              <span>前缀</span>
              <input className="input" value={mapping.auto_no_prefix}
                maxLength={16}
                onChange={(e) => updatePrefix(e.target.value)}
                onBlur={() => {
                  if (mapping.auto_generate_no) reparse({});
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && mapping.auto_generate_no) reparse({});
                }} />
            </label>
          </div>
          {preview.sequence_warning && (
            <div className="notice roster-sequence-warning" role="status">
              <span>这一列看着像序号，建议用自动生成。</span>
              <button type="button" className="btn btn-sm"
                onClick={() => reparse({ student_no_col: "", auto_generate_no: true })}>
                一键改用自动生成
              </button>
            </div>
          )}
          <div className="roster-preview-head">
            <div>
              <div className="sm">
                识别 {summary.total} 行：可导入 {summary.ok}
                {summary.auto_no ? `（自动编号 ${summary.auto_no}）` : ""}
                、重复 {duplicateCount}、格式错 {summary.invalid}、已跳过 {summary.skipped}
              </div>
              <div className="xs dim" style={{ marginTop: 2 }}>
                与库内重复的行确认后会更新姓名；文件内重复和无效行会跳过。
              </div>
            </div>
            <div className="roster-preview-actions">
              <button type="button" className="btn btn-quiet" onClick={clearPreview}>
                取消
              </button>
              <button type="button" className="btn btn-primary"
                onClick={doImport} disabled={importing || importableCount === 0}>
                {importing ? "正在导入…" : `确认导入 ${importableCount} 人`}
              </button>
            </div>
          </div>
          <div className="roster-table-wrap">
            <table className="roster-table">
              <thead>
                <tr><th>行号</th><th>学号</th><th>姓名</th><th>状态</th><th>操作</th></tr>
              </thead>
              <tbody>
                {preview.rows.map((row, index) => {
                  const isSkipped = skippedLines.has(row.line);
                  const status = isSkipped
                    ? { label: "已跳过", className: "is-skip" }
                    : rosterStatus(row);
                  return (
                    <tr key={`${row.line}-${row.student_no}-${index}`}>
                      <td className="num">{row.line}</td>
                      <td className="num">{row.student_no || "—"}</td>
                      <td>{row.real_name || "—"}</td>
                      <td>
                        <span className={`roster-status ${status.className}`}>{status.label}</span>
                        {!isSkipped && row.reason && row.reason !== status.label
                          && <span className="roster-reason">{row.reason}</span>}
                        {isSkipped && <span className="roster-reason">已跳过此行</span>}
                      </td>
                      <td>
                        <button type="button" className="btn btn-sm btn-quiet"
                          onClick={() => toggleSkip(row.line)}>
                          {isSkipped ? "恢复此行" : "跳过此行"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <form className="roster-manual" onSubmit={doAdd}>
        <div className="side-title">手动添加</div>
        <input className="input" value={manualNo}
          onChange={(e) => setManualNo(e.target.value)}
          placeholder="学号" aria-label="手动添加学号" />
        <input className="input" value={manualName}
          onChange={(e) => setManualName(e.target.value)}
          placeholder="姓名" aria-label="手动添加姓名" />
        <button type="submit" className="btn btn-primary" disabled={adding}>
          {adding ? "添加中…" : "添加"}
        </button>
      </form>

      <div className="roster-paste">
        <button
          type="button"
          className="btn btn-sm btn-quiet roster-paste-toggle"
          aria-expanded={pasteOpen}
          aria-controls="roster-paste-panel"
          onClick={() => {
            setPasteOpen((open) => !open);
            setPasteError("");
          }}
        >
          {pasteOpen ? "收起批量粘贴" : "批量粘贴添加"}
        </button>
        {pasteOpen && (
          <div className="roster-paste-panel" id="roster-paste-panel">
            <label className="field roster-paste-field">
              <span>每行一个学生，支持「学号,姓名」或「学号 姓名」</span>
              <textarea
                className="textarea"
                rows={5}
                value={pasteText}
                onChange={(e) => updatePasteText(e.target.value)}
                placeholder={"2026001,张三\n2026002 李四\n2026003\t王五"}
                aria-label="批量粘贴名单"
              />
            </label>
            {pasteParsing && <div className="xs dim">正在识别…</div>}
            {pasteError && <div className="notice roster-paste-error">{pasteError}</div>}
            {pastePreview && (
              <>
                <div className="roster-paste-summary">
                  识别 {pastePreview.summary.total} 行：可添加 {pastePreview.summary.addable}
                  、重复 {pastePreview.summary.duplicates}
                  、格式错 {pastePreview.summary.invalid}
                </div>
                <div className="roster-paste-rows">
                  {pastePreview.rows.map((row) => {
                    const status = rosterStatus(row);
                    return (
                      <div
                        className={`roster-paste-row ${status.className}`}
                        key={`${row.source_line}-${row.import_line}`}
                      >
                        <span className="num">第 {row.source_line} 行</span>
                        <span className="roster-paste-value">
                          {row.student_no || "—"} · {row.real_name || "—"}
                        </span>
                        <span className={`roster-status ${status.className}`}>
                          {status.label}
                        </span>
                        <span className="roster-paste-reason">
                          {row.reason || status.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="roster-paste-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={doPasteImport}
                    disabled={pasteImporting || pastePreview.summary.addable === 0}
                  >
                    {pasteImporting
                      ? "正在添加…"
                      : `确认添加 ${pastePreview.summary.addable} 人`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="roster-list-head">
        <input
          className="input roster-search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisibleCount(ROSTER_PAGE_SIZE);
          }}
          placeholder="按学号或姓名搜索"
          aria-label="搜索学生名单"
        />
        <span className="xs dim">{needle ? `显示 ${filtered.length} 人` : "名单入库后可用于后续作答校验"}</span>
      </div>

      {cur && roster === null && !loadErr && <div className="loading" style={{ padding: "24px 0" }}>正在读取名单…</div>}
      {roster !== null && roster.length === 0 && (
        <div className="roster-empty">还没有名单，把 Excel 拖进来就行</div>
      )}
      {roster !== null && roster.length > 0 && filtered.length === 0 && (
        <div className="roster-empty">没有匹配的学号或姓名</div>
      )}
      {selectedNos.size > 0 && (
        <div className="roster-selection-bar">
          <span className="sm">已选 {selectedNos.size} 人</span>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--s3)" }}>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              aria-label="取消选择"
              onClick={() => setSelectedNos(new Set())}
            >
              取消选择
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => doBulkDelete()}
              disabled={bulkDeleting}
            >
              {bulkDeleting ? "删除中…" : `删除选中（${selectedNos.size}）`}
            </button>
          </div>
        </div>
      )}
      {filtered.length > 0 && (
        <div className="roster-table-wrap roster-list-wrap">
          <table className="roster-table roster-list-table">
            <thead>
              <tr>
                <th className="roster-select-cell">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectVisible}
                    aria-label="全选当前显示行"
                  />
                </th>
                <th>学号</th><th>姓名</th><th>加入时间</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.student_no}>
                  <td className="roster-select-cell">
                    <input
                      type="checkbox"
                      checked={selectedNos.has(row.student_no)}
                      onChange={() => toggleSelected(row.student_no)}
                      aria-label={`选择 ${row.student_no}`}
                    />
                  </td>
                  <td className="num">
                    {editing?.original === row.student_no
                      ? <input className="input roster-inline-input" value={editing.student_no}
                        aria-label="编辑学号"
                        onChange={(e) => setEditing({ ...editing, student_no: e.target.value })} />
                      : row.student_no}
                  </td>
                  <td>
                    {editing?.original === row.student_no
                      ? <input className="input roster-inline-input" value={editing.real_name}
                        aria-label="编辑姓名"
                        onChange={(e) => setEditing({ ...editing, real_name: e.target.value })} />
                      : row.real_name}
                  </td>
                  <td className="num dim">{row.created_at}</td>
                  <td>
                    {editing?.original === row.student_no ? (
                      <span className="roster-row-actions">
                        <button type="button" className="btn btn-sm btn-primary"
                          onClick={saveEdit} disabled={savingEdit}>
                          {savingEdit ? "保存中…" : "保存"}
                        </button>
                        <button type="button" className="btn btn-sm btn-quiet"
                          onClick={() => setEditing(null)}>取消</button>
                      </span>
                    ) : (
                      <span className="roster-row-actions">
                        <button type="button" className="btn btn-sm btn-quiet"
                          onClick={() => beginEdit(row)}>编辑</button>
                        <button type="button" className="btn btn-sm btn-quiet roster-delete"
                          onClick={() => doDelete(row.student_no)} disabled={deleting === row.student_no}>
                          {deleting === row.student_no ? "删除中…" : "删除"}
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 0 && (
        <div className="roster-pagination">
          <span className="sm dim">
            共 {filtered.length} 人 · 已显示 {visibleRows.length} 条
          </span>
          {hasMoreRows ? (
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => setVisibleCount(filtered.length)}
            >
              展开全部（其余 {filtered.length - visibleRows.length} 人）
            </button>
          ) : filtered.length > ROSTER_PAGE_SIZE ? (
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => setVisibleCount(ROSTER_PAGE_SIZE)}
            >
              收起（只看前 {ROSTER_PAGE_SIZE} 人）
            </button>
          ) : (
            <span className="sm dim">已全部显示</span>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

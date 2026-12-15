"use strict";

/* A.note — standalone PWA.
   Notes live in localStorage on this device and, if the user sets it up,
   sync through a private GitHub repository (Contents API).
   No notes and no token are ever hard-coded here. */

var SUBJECTS = ["Planning", "Structure", "Regulations", "Construction"];
var DATA_KEY = "a-note-data-v1";
var SYNC_KEY = "a-note-sync-v1";

/* ---------------- pure data / merge logic (also tested in Node) ---------------- */

function normalizeNote(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id),
    title: typeof raw.title === "string" ? raw.title : "",
    body: typeof raw.body === "string" ? raw.body : "",
    date: typeof raw.date === "string" && raw.date ? raw.date : "",
    type: raw.type === "keyword" ? "keyword" : "exam",
    category: raw.category === "work" ? "work" : "study",
    examYear: typeof raw.examYear === "string" ? raw.examYear : "",
    subject: SUBJECTS.indexOf(raw.subject) >= 0 ? raw.subject : "",
    questionNo: typeof raw.questionNo === "string" ? raw.questionNo : "",
    keywords: Array.isArray(raw.keywords)
      ? raw.keywords.filter(function (k) { return typeof k === "string" && k.trim(); }).map(function (k) { return k.trim(); })
      : [],
    images: (Array.isArray(raw.images) ? raw.images : (typeof raw.image === "string" && raw.image ? [raw.image] : []))
      .filter(function (src) { return typeof src === "string" && src.indexOf("data:image/") === 0; })
      .slice(0, 12),
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

function normalizeData(raw) {
  var notes = [];
  var tombstones = [];
  if (raw && Array.isArray(raw.notes)) {
    raw.notes.forEach(function (n) {
      var note = normalizeNote(n);
      if (note) notes.push(note);
    });
  }
  if (raw && Array.isArray(raw.tombstones)) {
    raw.tombstones.forEach(function (t) {
      if (t && t.id) tombstones.push({ id: String(t.id), deletedAt: Number(t.deletedAt) || 0 });
    });
  }
  return { notes: notes, tombstones: tombstones };
}

/* Merge two datasets by note id. Newest updatedAt wins; a tombstone
   newer than (or as new as) the note deletes it, so deletions propagate
   between devices. A note edited after it was deleted elsewhere wins
   over the tombstone and comes back. */
function mergeData(a, b) {
  var left = normalizeData(a);
  var right = normalizeData(b);
  var notesById = {};
  var tombsById = {};

  [left, right].forEach(function (data) {
    data.notes.forEach(function (note) {
      var existing = notesById[note.id];
      if (!existing || note.updatedAt > existing.updatedAt) notesById[note.id] = note;
    });
    data.tombstones.forEach(function (tomb) {
      var existing = tombsById[tomb.id];
      if (!existing || tomb.deletedAt > existing.deletedAt) tombsById[tomb.id] = tomb;
    });
  });

  var notes = [];
  Object.keys(notesById).forEach(function (id) {
    var note = notesById[id];
    var tomb = tombsById[id];
    if (tomb && tomb.deletedAt >= note.updatedAt) return; // deleted
    if (tomb) delete tombsById[id]; // edited after deletion: note wins
    notes.push(note);
  });

  notes.sort(function (x, y) {
    if (x.date !== y.date) return x.date < y.date ? 1 : -1;
    return y.updatedAt - x.updatedAt;
  });

  return {
    notes: notes,
    tombstones: Object.keys(tombsById).map(function (id) { return tombsById[id]; })
  };
}

function parseKeywords(text) {
  var seen = {};
  var out = [];
  String(text || "").split(/[,、\n]/).forEach(function (part) {
    var keyword = part.trim();
    if (keyword && !seen[keyword]) { seen[keyword] = true; out.push(keyword); }
  });
  return out;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { mergeData: mergeData, normalizeData: normalizeData, parseKeywords: parseKeywords };
}

/* ---------------- browser app ---------------- */

if (typeof document !== "undefined") {
  (function () {
    var state = {
      data: { notes: [], tombstones: [] },
      view: "timeline",
      filter: "all",
      search: "",
      month: null,
      keyword: null,
      editingId: null,
      detailId: null,
      formType: "exam",
      formCategory: "study",
      formImages: [],
      syncing: false,
      syncTimer: null
    };

    function $(id) { return document.getElementById(id); }
    function esc(text) {
      return String(text == null ? "" : text)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    function todayStr() {
      var d = new Date();
      var m = String(d.getMonth() + 1).padStart(2, "0");
      var day = String(d.getDate()).padStart(2, "0");
      return d.getFullYear() + "-" + m + "-" + day;
    }
    function newId() {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
      return "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
    var toastTimer = null;
    function toast(message) {
      var el = $("toast");
      el.textContent = message;
      el.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
    }

    /* ----- local storage ----- */
    function loadLocal() {
      try {
        var raw = localStorage.getItem(DATA_KEY);
        state.data = raw ? mergeData(JSON.parse(raw), null) : { notes: [], tombstones: [] };
      } catch (e) {
        state.data = { notes: [], tombstones: [] };
      }
    }
    function saveLocal() {
      try {
        localStorage.setItem(DATA_KEY, JSON.stringify(state.data));
        return true;
      } catch (e) {
        toast("Storage full on this device — sync or export a backup now");
        return false;
      }
    }
    function loadSyncSettings() {
      try {
        var raw = localStorage.getItem(SYNC_KEY);
        if (!raw) return null;
        var s = JSON.parse(raw);
        if (!s.owner || !s.repo || !s.token) return null;
        return {
          owner: String(s.owner).trim(),
          repo: String(s.repo).trim(),
          branch: String(s.branch || "main").trim() || "main",
          path: String(s.path || "notes.json").trim() || "notes.json",
          token: String(s.token)
        };
      } catch (e) { return null; }
    }

    /* ----- filtering ----- */
    function visibleNotes() {
      var query = state.search.trim().toLowerCase();
      return state.data.notes.filter(function (note) {
        if (state.filter !== "all" && note.category !== state.filter) return false;
        if (state.view === "timeline" && state.month !== null) {
          if (Number(note.date.slice(5, 7)) !== state.month) return false;
        }
        if (query) {
          var haystack = (note.title + "\n" + note.body + "\n" + note.keywords.join(" ")).toLowerCase();
          if (haystack.indexOf(query) < 0) return false;
        }
        return true;
      });
    }
    function metaText(note) {
      var parts = [note.category === "work" ? "Work note" : "Study note"];
      parts.push(note.type === "keyword" ? "Keyword note" : "Past exam note");
      if (note.examYear) parts.push(note.examYear);
      if (note.subject) parts.push(note.subject);
      if (note.questionNo) parts.push("Q" + note.questionNo);
      if (note.date) parts.push(note.date);
      return parts.join(" · ");
    }
    function noteThumbs(note) {
      if (!note.images || !note.images.length) return "";
      var shown = note.images.slice(0, 3).map(function (src) {
        return '<img src="' + esc(src) + '" alt="">';
      }).join("");
      var more = note.images.length > 3 ? '<span class="thumb-more">+' + (note.images.length - 3) + "</span>" : "";
      return '<div class="note-thumbs">' + shown + more + "</div>";
    }
    function noteRow(note) {
      var preview = note.body.trim();
      return '<button type="button" class="note-row" data-note="' + esc(note.id) + '">' +
        '<div class="note-title">' + esc(note.title || "Untitled") + "</div>" +
        (preview ? '<div class="note-preview">' + esc(preview) + "</div>" : "") +
        noteThumbs(note) +
        '<div class="note-meta">' + esc(metaText(note)) + "</div>" +
        (note.keywords.length ? '<div class="note-keywords">' + esc(note.keywords.join("  ")) + "</div>" : "") +
        "</button>";
    }
    function emptyHtml(title, lines) {
      return '<div class="empty"><p class="empty-title">' + esc(title) + "</p>" +
        lines.map(function (line) { return "<p>" + esc(line) + "</p>"; }).join("") + "</div>";
    }

    /* ----- views ----- */
    function dateLabel(dateStr) {
      if (!dateStr) return "No date";
      var today = todayStr();
      var yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      var yStr = yesterday.getFullYear() + "-" +
        String(yesterday.getMonth() + 1).padStart(2, "0") + "-" +
        String(yesterday.getDate()).padStart(2, "0");
      if (dateStr === today) return "Today · " + dateStr;
      if (dateStr === yStr) return "Yesterday · " + dateStr;
      return dateStr;
    }
    function renderTimeline(notes) {
      if (!notes.length) {
        return state.data.notes.length
          ? emptyHtml("Nothing here", ["No notes match this filter."])
          : emptyHtml("No notes yet", ["Tap + to write the first one.", "Notes can be past exam notes or keyword notes, Study or Work."]);
      }
      var html = "";
      var lastDate = null;
      notes.forEach(function (note) {
        if (note.date !== lastDate) {
          html += '<h2 class="group-heading">' + esc(dateLabel(note.date)) + "</h2>";
          lastDate = note.date;
        }
        html += noteRow(note);
      });
      return html;
    }
    function renderExams(notes) {
      if (!notes.length) {
        return emptyHtml("No notes here", ["Past exam notes appear here by exam year and subject."]);
      }
      var byYear = {};
      var unsorted = [];
      notes.forEach(function (note) {
        if (note.type === "keyword" || (!note.examYear && !note.subject)) {
          unsorted.push(note);
        } else {
          var year = note.examYear || "No year";
          if (!byYear[year]) byYear[year] = {};
          var subject = note.subject || "Unsorted";
          if (!byYear[year][subject]) byYear[year][subject] = [];
          byYear[year][subject].push(note);
        }
      });
      var years = Object.keys(byYear).sort(function (a, b) {
        if (a === "No year") return 1;
        if (b === "No year") return -1;
        return a < b ? 1 : -1;
      });
      var html = "";
      years.forEach(function (year) {
        html += '<h2 class="group-heading">' + esc(year) + "</h2>";
        SUBJECTS.concat(["Unsorted"]).forEach(function (subject) {
          var list = byYear[year][subject];
          if (!list || !list.length) return;
          html += '<h3 class="sub-heading">' + esc(subject) + "</h3>";
          list.forEach(function (note) { html += noteRow(note); });
        });
      });
      if (unsorted.length) {
        html += '<h2 class="group-heading">Unsorted</h2>';
        unsorted.forEach(function (note) { html += noteRow(note); });
      }
      return html;
    }
    function renderKeywords(notes) {
      var counts = {};
      notes.forEach(function (note) {
        note.keywords.forEach(function (keyword) {
          counts[keyword] = (counts[keyword] || 0) + 1;
        });
      });
      var keywords = Object.keys(counts).sort(function (a, b) {
        return counts[b] - counts[a] || (a < b ? -1 : 1);
      });
      if (!keywords.length) {
        return emptyHtml("No keywords yet", ["Add keywords to a note and they will fill this page."]);
      }
      var max = counts[keywords[0]];
      var html = '<div class="keyword-wall">';
      keywords.forEach(function (keyword, i) {
        var size = Math.round(15 + 15 * (counts[keyword] / max));
        var rotate = ((i * 37) % 5) - 2;
        html += '<button type="button" class="keyword-scrap tone-' + (i % 4) +
          (state.keyword === keyword ? " is-active" : "") +
          '" data-keyword="' + esc(keyword) +
          '" style="font-size:' + size + "px;transform:rotate(" + rotate + 'deg)">' +
          esc(keyword) + '<span class="kw-count">' + counts[keyword] + "</span></button>";
      });
      html += "</div>";
      if (state.keyword) {
        var related = notes.filter(function (note) {
          return note.keywords.indexOf(state.keyword) >= 0;
        });
        html += '<div class="keyword-related"><h2 class="group-heading">' +
          esc(state.keyword) + " · " + related.length + (related.length === 1 ? " note" : " notes") + "</h2>";
        related.forEach(function (note) { html += noteRow(note); });
        html += "</div>";
      }
      return html;
    }

    function render() {
      var titles = { timeline: "Timeline", exams: "Exams", keywords: "Keywords" };
      $("view-title").textContent = titles[state.view];
      var notes = visibleNotes();
      var total = state.data.notes.length;
      $("note-count").textContent = total + (total === 1 ? " note" : " notes");
      $("month-strip").hidden = state.view !== "timeline";
      document.querySelectorAll(".rail-btn").forEach(function (btn) {
        btn.classList.toggle("is-active", btn.dataset.view === state.view);
      });
      document.querySelectorAll(".filter-btn").forEach(function (btn) {
        btn.classList.toggle("is-active", btn.dataset.filter === state.filter);
      });
      var html = state.view === "timeline" ? renderTimeline(notes)
        : state.view === "exams" ? renderExams(notes)
        : renderKeywords(notes);
      $("content").innerHTML = html;
    }

    function buildMonthStrip() {
      var names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      var current = new Date().getMonth() + 1;
      $("month-strip").innerHTML = names.map(function (name, i) {
        var month = i + 1;
        return '<button type="button" data-month="' + month + '"' +
          (month === current ? ' class="is-current"' : "") + ">" + name + "</button>";
      }).join("");
      $("month-strip").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-month]");
        if (!btn) return;
        var month = Number(btn.dataset.month);
        state.month = state.month === month ? null : month;
        document.querySelectorAll("#month-strip button").forEach(function (b) {
          b.classList.toggle("is-active", Number(b.dataset.month) === state.month);
        });
        render();
      });
    }

    /* ----- sheets ----- */
    function openSheet(id) { $(id).hidden = false; $(id).scrollTop = 0; }
    function closeSheet(id) { $(id).hidden = true; }

    function findNote(id) {
      return state.data.notes.filter(function (n) { return n.id === id; })[0] || null;
    }
    function openDetail(id) {
      var note = findNote(id);
      if (!note) return;
      state.detailId = id;
      $("detail-body").innerHTML =
        '<h1 class="detail-title">' + esc(note.title || "Untitled") + "</h1>" +
        '<div class="detail-meta">' + esc(metaText(note)) + "</div>" +
        (note.keywords.length ? '<div class="detail-keywords">' + esc(note.keywords.join("  ")) + "</div>" : "") +
        (note.images && note.images.length
          ? '<div class="detail-images">' + note.images.map(function (src) {
              return '<img src="' + esc(src) + '" alt="">';
            }).join("") + "</div>"
          : "") +
        '<div class="detail-content">' + esc(note.body) + "</div>";
      openSheet("detail");
    }

    function setSegmented(id, value) {
      document.querySelectorAll("#" + id + " button").forEach(function (btn) {
        btn.classList.toggle("is-active", btn.dataset.value === value);
      });
    }
    function renderEditorImages() {
      $("f-images").innerHTML = state.formImages.map(function (src, i) {
        return '<figure class="editor-image"><img src="' + esc(src) + '" alt="">' +
          '<button type="button" data-remove-image="' + i + '" aria-label="Remove image">&times;</button></figure>';
      }).join("");
    }
    function compressImageFile(file) {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          URL.revokeObjectURL(url);
          try {
            var attempt = function (maxSide, quality) {
              var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
              var canvas = document.createElement("canvas");
              canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
              canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
              var ctx = canvas.getContext("2d");
              ctx.fillStyle = "#fff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              return canvas.toDataURL("image/jpeg", quality);
            };
            var out = attempt(1280, 0.82);
            if (out.length > 900000) out = attempt(960, 0.72);
            resolve(out);
          } catch (e) { reject(e); }
        };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("image decode failed")); };
        img.src = url;
      });
    }
    function openEditor(id) {
      var note = id ? findNote(id) : null;
      state.editingId = note ? note.id : null;
      state.formType = note ? note.type : "exam";
      state.formCategory = note ? note.category : "study";
      $("editor-heading").textContent = note ? "Edit note" : "New note";
      $("f-title").value = note ? note.title : "";
      $("f-body").value = note ? note.body : "";
      $("f-date").value = note && note.date ? note.date : todayStr();
      $("f-keywords").value = note ? note.keywords.join(", ") : "";
      $("f-year").value = note ? note.examYear : "";
      $("f-question").value = note ? note.questionNo : "";
      $("f-subject").value = note ? note.subject : "";
      state.formImages = note && note.images ? note.images.slice() : [];
      renderEditorImages();
      $("editor-delete").hidden = !note;
      setSegmented("f-type", state.formType);
      setSegmented("f-category", state.formCategory);
      $("exam-fields").hidden = state.formType === "keyword";
      openSheet("editor");
      if (!note) setTimeout(function () { $("f-title").focus(); }, 60);
    }
    function saveEditor() {
      var now = Date.now();
      var existing = state.editingId ? findNote(state.editingId) : null;
      var note = {
        id: existing ? existing.id : newId(),
        title: $("f-title").value.trim(),
        body: $("f-body").value,
        date: $("f-date").value || todayStr(),
        type: state.formType,
        category: state.formCategory,
        examYear: state.formType === "keyword" ? "" : $("f-year").value.trim(),
        subject: state.formType === "keyword" ? "" : $("f-subject").value,
        questionNo: state.formType === "keyword" ? "" : $("f-question").value.trim(),
        keywords: parseKeywords($("f-keywords").value),
        images: state.formImages.slice(),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
      };
      if (!note.title && !note.body.trim() && !note.images.length) { toast("Write a title or some content first"); return; }
      state.data = mergeData(state.data, { notes: [note], tombstones: [] });
      saveLocal();
      closeSheet("editor");
      render();
      if (state.detailId === note.id && !$("detail").hidden) openDetail(note.id);
      scheduleSync();
      toast("Saved");
    }
    function deleteNote(id) {
      var note = findNote(id);
      if (!note) return;
      if (!window.confirm("Delete this note?\n\n" + (note.title || "Untitled"))) return;
      state.data = mergeData(state.data, {
        notes: [],
        tombstones: [{ id: id, deletedAt: Date.now() }]
      });
      saveLocal();
      closeSheet("editor");
      closeSheet("detail");
      render();
      scheduleSync();
      toast("Deleted");
    }

    /* ----- PDF export (print) ----- */
    function exportPdf(notes, label) {
      if (!notes.length) { toast("No notes to export"); return; }
      var html = '<div class="print-head">A.note · ' + esc(label) + " · " + esc(todayStr()) + "</div>";
      notes.forEach(function (note) {
        html += '<article class="print-note">' +
          '<h1 class="print-title">' + esc(note.title || "Untitled") + "</h1>" +
          '<div class="print-meta">' + esc(metaText(note)) +
          (note.keywords.length ? "<br>" + esc(note.keywords.join("  ")) : "") + "</div>" +
          (note.images && note.images.length
            ? '<div class="print-images">' + note.images.map(function (src) {
                return '<img src="' + esc(src) + '" alt="">';
              }).join("") + "</div>"
            : "") +
          '<div class="print-body">' + esc(note.body) + "</div></article>";
      });
      $("print-area").innerHTML = html;
      var oldTitle = document.title;
      document.title = "A.note-" + todayStr();
      var restore = function () { document.title = oldTitle; window.removeEventListener("afterprint", restore); };
      window.addEventListener("afterprint", restore);
      /* Give webfonts a moment so Chinese/Japanese print correctly. */
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () { window.print(); });
      } else {
        window.print();
      }
    }

    /* ----- JSON backup ----- */
    function exportJson() {
      var blob = new Blob([JSON.stringify(state.data, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "a-note-backup-" + todayStr() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }
    function importJson(text) {
      var parsed;
      try { parsed = JSON.parse(text); } catch (e) { toast("That is not valid JSON"); return; }
      if (!parsed || !Array.isArray(parsed.notes)) { toast("No notes found in that JSON"); return; }
      state.data = mergeData(state.data, parsed);
      saveLocal();
      render();
      scheduleSync();
      toast("Imported · " + state.data.notes.length + " notes");
    }

    /* ----- GitHub sync ----- */
    function setSyncStatus(text) { $("sync-status").textContent = text; }
    function refreshSyncStatus() {
      if (state.syncing) return;
      if (!loadSyncSettings()) setSyncStatus("Not set up");
      else if (!navigator.onLine) setSyncStatus("Offline");
      else setSyncStatus("Synced");
    }
    function encodeBase64Utf8(text) {
      var bytes = new TextEncoder().encode(text);
      var binary = "";
      var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    }
    function decodeBase64Utf8(base64) {
      var binary = atob(String(base64).replace(/\s/g, ""));
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    function contentsUrl(settings) {
      var path = settings.path.split("/").map(encodeURIComponent).join("/");
      return "https://api.github.com/repos/" + encodeURIComponent(settings.owner) + "/" +
        encodeURIComponent(settings.repo) + "/contents/" + path;
    }
    function githubHeaders(settings) {
      return {
        "Authorization": "Bearer " + settings.token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      };
    }
    function fetchRemote(settings) {
      return fetch(contentsUrl(settings) + "?ref=" + encodeURIComponent(settings.branch), {
        headers: githubHeaders(settings), cache: "no-store"
      }).then(function (res) {
        if (res.status === 404) return { exists: false, sha: null, data: { notes: [], tombstones: [] } };
        if (!res.ok) throw new Error("GitHub " + res.status);
        return res.json().then(function (json) {
          function parseRemote(text) {
            if (!text && !json.size) return { exists: true, sha: json.sha, data: { notes: [], tombstones: [] } };
            var data;
            try { data = JSON.parse(text); } catch (e) {
              /* Never treat an unreadable remote file as empty: syncing
                 would then push local notes over it and lose the rest. */
              throw new Error("remote notes unreadable, not overwriting");
            }
            return { exists: true, sha: json.sha, data: normalizeData(data) };
          }
          if (json.content && json.encoding !== "none") {
            return parseRemote(decodeBase64Utf8(json.content));
          }
          /* Files over 1 MB come back with empty content; fetch raw instead. */
          return fetch(contentsUrl(settings) + "?ref=" + encodeURIComponent(settings.branch), {
            headers: Object.assign({}, githubHeaders(settings), { "Accept": "application/vnd.github.raw+json" }),
            cache: "no-store"
          }).then(function (rawRes) {
            if (!rawRes.ok) throw new Error("GitHub " + rawRes.status);
            return rawRes.text();
          }).then(parseRemote);
        });
      });
    }
    function pushRemote(settings, data, sha) {
      var body = {
        message: "A.note sync " + new Date().toISOString(),
        content: encodeBase64Utf8(JSON.stringify(data, null, 2)),
        branch: settings.branch
      };
      if (sha) body.sha = sha;
      return fetch(contentsUrl(settings), {
        method: "PUT",
        headers: Object.assign({ "Content-Type": "application/json" }, githubHeaders(settings)),
        body: JSON.stringify(body)
      }).then(function (res) {
        if (!res.ok) {
          var err = new Error("GitHub " + res.status);
          err.status = res.status;
          throw err;
        }
        return res.json();
      });
    }
    function syncNow(manual) {
      var settings = loadSyncSettings();
      if (!settings) {
        setSyncStatus("Not set up");
        if (manual) { openSettings(); toast("Set up sync first"); }
        return Promise.resolve(false);
      }
      if (!navigator.onLine) { setSyncStatus("Offline"); return Promise.resolve(false); }
      if (state.syncing) return Promise.resolve(false);
      state.syncing = true;
      setSyncStatus("Syncing");
      return fetchRemote(settings).then(function (remote) {
        var merged = mergeData(state.data, remote.data);
        state.data = merged;
        saveLocal();
        render();
        var remoteJson = JSON.stringify(normalizeData(remote.data));
        var mergedJson = JSON.stringify(merged);
        if (remote.exists && remoteJson === mergedJson) return null;
        return pushRemote(settings, merged, remote.sha).catch(function (err) {
          if (err.status !== 409 && err.status !== 422) throw err;
          /* Conflict: someone else pushed first. Refetch, merge, retry once. */
          return fetchRemote(settings).then(function (fresh) {
            var remerged = mergeData(state.data, fresh.data);
            state.data = remerged;
            saveLocal();
            render();
            return pushRemote(settings, remerged, fresh.sha);
          });
        });
      }).then(function () {
        state.syncing = false;
        setSyncStatus("Synced");
        $("sync-message").textContent = "Synced " + new Date().toLocaleTimeString() + ".";
        return true;
      }).catch(function (err) {
        state.syncing = false;
        var offline = !navigator.onLine || err instanceof TypeError;
        setSyncStatus(offline ? "Offline" : "Sync failed");
        $("sync-message").textContent = offline
          ? "Offline. Notes are saved on this device and will sync later."
          : "Sync failed (" + err.message + "). Check the owner, private repo name, branch, and that the token can read/write Contents in that repo.";
        if (manual && !offline) toast("Sync failed — see Settings");
        return false;
      });
    }
    function scheduleSync() {
      if (!loadSyncSettings()) return;
      clearTimeout(state.syncTimer);
      state.syncTimer = setTimeout(function () { syncNow(false); }, 1500);
    }

    /* ----- settings ----- */
    function openSettings() {
      var s = loadSyncSettings();
      $("s-owner").value = s ? s.owner : "";
      $("s-repo").value = s ? s.repo : "";
      $("s-branch").value = s ? s.branch : "main";
      $("s-path").value = s ? s.path : "notes.json";
      $("s-token").value = s ? s.token : "";
      openSheet("settings");
    }

    /* ----- events ----- */
    function bind() {
      document.querySelectorAll(".rail-btn").forEach(function (btn) {
        btn.addEventListener("click", function () { state.view = btn.dataset.view; render(); });
      });
      document.querySelectorAll(".filter-btn").forEach(function (btn) {
        btn.addEventListener("click", function () { state.filter = btn.dataset.filter; render(); });
      });
      $("search").addEventListener("input", function (event) {
        state.search = event.target.value;
        render();
      });
      $("content").addEventListener("click", function (event) {
        var kw = event.target.closest("[data-keyword]");
        if (kw) {
          state.keyword = state.keyword === kw.dataset.keyword ? null : kw.dataset.keyword;
          render();
          return;
        }
        var row = event.target.closest("[data-note]");
        if (row) openDetail(row.dataset.note);
      });
      $("rail-add").addEventListener("click", function () { openEditor(null); });
      $("rail-settings").addEventListener("click", openSettings);
      document.querySelectorAll("[data-close]").forEach(function (btn) {
        btn.addEventListener("click", function () { closeSheet(btn.dataset.close); });
      });
      $("detail-edit").addEventListener("click", function () { openEditor(state.detailId); });
      $("detail-delete").addEventListener("click", function () { deleteNote(state.detailId); });
      $("detail-pdf").addEventListener("click", function () {
        var note = findNote(state.detailId);
        if (note) exportPdf([note], note.title || "Note");
      });
      $("export-pdf").addEventListener("click", function () {
        var label = state.view === "keywords" && state.keyword ? state.keyword
          : { timeline: "Timeline", exams: "Exams", keywords: "Keywords" }[state.view];
        var notes = visibleNotes();
        if (state.view === "keywords" && state.keyword) {
          notes = notes.filter(function (n) { return n.keywords.indexOf(state.keyword) >= 0; });
        }
        exportPdf(notes, label);
      });
      $("editor-save").addEventListener("click", saveEditor);
      $("f-image-file").addEventListener("change", function (event) {
        var files = Array.prototype.slice.call(event.target.files || []);
        event.target.value = "";
        if (!files.length) return;
        var room = 12 - state.formImages.length;
        if (room <= 0) { toast("Up to 12 images per note"); return; }
        if (files.length > room) toast("Up to 12 images per note");
        files.slice(0, room).reduce(function (chain, file) {
          return chain.then(function () {
            return compressImageFile(file).then(function (src) {
              state.formImages.push(src);
              renderEditorImages();
            }).catch(function () { toast("That image could not be read"); });
          });
        }, Promise.resolve());
      });
      $("f-images").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-remove-image]");
        if (!btn) return;
        state.formImages.splice(Number(btn.dataset.removeImage), 1);
        renderEditorImages();
      });
      $("editor-delete").addEventListener("click", function () { deleteNote(state.editingId); });
      $("editor-form").addEventListener("submit", function (event) { event.preventDefault(); saveEditor(); });
      $("f-type").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-value]");
        if (!btn) return;
        state.formType = btn.dataset.value;
        setSegmented("f-type", state.formType);
        $("exam-fields").hidden = state.formType === "keyword";
      });
      $("f-category").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-value]");
        if (!btn) return;
        state.formCategory = btn.dataset.value;
        setSegmented("f-category", state.formCategory);
      });
      $("sync-now").addEventListener("click", function () { syncNow(true); });
      $("sync-save").addEventListener("click", function () {
        var settings = {
          owner: $("s-owner").value.trim(),
          repo: $("s-repo").value.trim(),
          branch: $("s-branch").value.trim() || "main",
          path: $("s-path").value.trim() || "notes.json",
          token: $("s-token").value.trim()
        };
        if (!settings.owner || !settings.repo || !settings.token) {
          toast("Owner, repo and token are required");
          return;
        }
        try { localStorage.setItem(SYNC_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
        syncNow(true);
      });
      $("sync-clear").addEventListener("click", function () {
        if (!window.confirm("Clear sync settings and token from this device? Notes stay on this device.")) return;
        localStorage.removeItem(SYNC_KEY);
        $("s-token").value = "";
        $("sync-message").textContent = "";
        refreshSyncStatus();
        toast("Sync settings cleared");
      });
      $("backup-export").addEventListener("click", exportJson);
      $("backup-file").addEventListener("change", function (event) {
        var file = event.target.files[0];
        if (!file) return;
        file.text().then(importJson);
        event.target.value = "";
      });
      $("backup-import-paste").addEventListener("click", function () {
        importJson($("backup-paste").value);
      });
      window.addEventListener("online", function () { refreshSyncStatus(); syncNow(false); });
      window.addEventListener("offline", refreshSyncStatus);
    }

    loadLocal();
    buildMonthStrip();
    bind();
    render();
    refreshSyncStatus();
    syncNow(false); // pull on open

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () { /* offline cache is optional */ });
      });
    }
  })();
}

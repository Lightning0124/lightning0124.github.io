(() => {
  const STORAGE_KEY = "dsestory_scenery_studio_v1";
  const SESSION_KEY = "dsestory_unlocked_data_v1";

  let DATA = null;
  let appInitialized = false;

  const defaultState = {
    theme: "light",
    favorites: [],
    mastered: [],
    clozeInputs: { 1: {}, 2: {}, 3: {} },
    stage3Checks: {},
    bestScores: { 1: null, 2: null, 3: null }
  };

  let state = loadState();
  let activeTab = "library";
  let selectedCategory = "全部";
  let selectedSubCategory = "全部";
  let selectedMood = "全部";
  let onlyFav = false;
  let hideMastered = false;
  let searchQuery = "";

  let activeCmp = 0;
  let activeMoodMx = 0;

  let activeStage = 1;
  let activePassageFilter = "all";
  let showHints = false;
  let gradedStage = null;
  let revealedStage = false;

  // 閃卡狀態
  let flashcardPool = [];
  let flashcardIdx = 0;
  let flashcardFlipped = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(defaultState),
        ...parsed,
        clozeInputs: { 1: {}, 2: {}, 3: {}, ...(parsed.clozeInputs || {}) },
        stage3Checks: parsed.stage3Checks || {},
        bestScores: { 1: null, 2: null, 3: null, ...(parsed.bestScores || {}) }
      };
    } catch {
      return structuredClone(defaultState);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeText(str) {
    return String(str || "")
      .trim()
      .replace(/[\s　]+/g, "")
      .replace(/[，。、；：！？「」『』（）—…,.!?;:'"()-]/g, "");
  }

  function showToast(msg) {
    const toast = document.getElementById("toast");
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.add("hidden"), 2000);
  }

  function applyTheme() {
    const isDark = state.theme === "dark";
    document.body.classList.toggle("dark", isDark);
    const icon = isDark ? "☀️" : "🌙";
    const t1 = document.getElementById("themeToggle");
    const t2 = document.getElementById("lockThemeToggle");
    if (t1) t1.textContent = icon;
    if (t2) t2.textContent = icon;
  }

  // ==================== 解密與鎖定機制（PBKDF2-SHA256 + AES-256-GCM） ====================
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function decryptPayload(password) {
    const enc = window.DSE_ENCRYPTED;
    if (!enc || enc.alg !== "AES-GCM" || !enc.data) {
      throw new Error("找不到加密資料檔（data.enc.js）。");
    }
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("目前瀏覽環境不支援 Web Crypto API，請透過 HTTPS 網址（例如 GitHub Pages）或 localhost 開啟。");
    }

    const encoder = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );

    const aesKey = await window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: base64ToBytes(enc.salt),
        iterations: Number(enc.iter),
        hash: "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );

    const decryptedBuffer = await window.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: base64ToBytes(enc.iv)
      },
      aesKey,
      base64ToBytes(enc.data)
    );

    const jsonText = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(jsonText);
  }

  function unlockAppWithData(data, persistSession) {
    DATA = data;
    if (persistSession) {
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
      } catch {
        // ignore storage quota errors
      }
    }

    document.getElementById("lockScreen").classList.add("hidden");
    document.getElementById("appShell").classList.remove("hidden");

    if (!appInitialized) {
      initHeader();
      initLibraryControls();
      initSkeletonControls();
      initClozeControls();
      initFlashcardModal();
      appInitialized = true;
    }

    renderAll();
  }

  function lockApp() {
    DATA = null;
    gradedStage = null;
    revealedStage = false;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }

    // 清空已渲染內容
    document.getElementById("materialGrid").innerHTML = "";
    document.getElementById("echoGrid").innerHTML = "";
    document.getElementById("clozeContainer").innerHTML = "";
    document.getElementById("compareContent").innerHTML = "";
    document.getElementById("moodMatrixResult").innerHTML = "";
    document.getElementById("flashcardModal").classList.add("hidden");

    document.getElementById("appShell").classList.add("hidden");
    document.getElementById("lockScreen").classList.remove("hidden");
    const pwInput = document.getElementById("passwordInput");
    pwInput.value = "";
    document.getElementById("lockError").classList.add("hidden");
    pwInput.focus();
  }

  function initLockScreen() {
    applyTheme();
    document.getElementById("lockThemeToggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      saveState();
      applyTheme();
    });

    const pwInput = document.getElementById("passwordInput");
    const togglePwBtn = document.getElementById("togglePwBtn");
    togglePwBtn.addEventListener("click", () => {
      const showing = pwInput.type === "text";
      pwInput.type = showing ? "password" : "text";
      togglePwBtn.textContent = showing ? "👁️" : "🙈";
    });

    // 若同一分頁已解鎖過，直接恢復
    try {
      const cached = sessionStorage.getItem(SESSION_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.materials)) {
          unlockAppWithData(parsed, false);
          return;
        }
      }
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
    }

    const form = document.getElementById("unlockForm");
    const errorEl = document.getElementById("lockError");
    const unlockBtn = document.getElementById("unlockBtn");
    const lockCard = document.getElementById("lockCard");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = pwInput.value;
      if (!pw) return;

      errorEl.classList.add("hidden");
      unlockBtn.disabled = true;
      unlockBtn.textContent = "⏳ 驗證解密中……";

      try {
        const decrypted = await decryptPayload(pw);
        const keep = document.getElementById("keepSessionChk").checked;
        pwInput.value = "";
        pwInput.type = "password";
        togglePwBtn.textContent = "👁️";
        unlockAppWithData(decrypted, keep);
      } catch (err) {
        const msg =
          err && err.name === "OperationError"
            ? "密碼錯誤，請再試一次。"
            : err && err.message
            ? err.message
            : "解密失敗，請確認密碼是否正確。";
        errorEl.textContent = msg;
        errorEl.classList.remove("hidden");
        lockCard.classList.remove("shake");
        void lockCard.offsetWidth;
        lockCard.classList.add("shake");
        pwInput.select();
      } finally {
        unlockBtn.disabled = false;
        unlockBtn.textContent = "🔓 解鎖進入";
      }
    });

    pwInput.focus();
  }

  // ==================== 主題與分頁切換 ====================
  function initHeader() {
    document.getElementById("themeToggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      saveState();
      applyTheme();
    });

    document.getElementById("lockBtn").addEventListener("click", lockApp);

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach((p) => {
          p.classList.toggle("active", p.id === `tab-${activeTab}`);
        });
      });
    });
  }

  function updateProgressBar() {
    if (!DATA) return;
    const total = DATA.materials.length;
    const masteredCount = state.mastered.length;
    const favCount = state.favorites.length;
    const completedStages = [1, 2, 3].filter((s) => state.bestScores[s] !== null).length;

    document.getElementById("masteredStat").innerHTML = `已熟記 <strong>${masteredCount}</strong> / ${total} 句`;
    document.getElementById("favoriteStat").innerHTML = `已收藏 <strong>${favCount}</strong> 句`;
    document.getElementById("favCountBadge").textContent = favCount;
    document.getElementById("clozeStat").innerHTML = `挖空完成：<strong>${completedStages} / 3 階</strong>`;
    const pct = total ? Math.round((masteredCount / total) * 100) : 0;
    document.getElementById("masteredProgressBar").style.width = `${pct}%`;

    [1, 2, 3].forEach((s) => {
      const el = document.getElementById(`stage${s}Best`);
      const best = state.bestScores[s];
      el.textContent = best === null ? "未作答" : `最佳 ${best}%`;
    });
  }

  // ==================== TAB 1: 描寫素材庫 ====================
  function getFilteredMaterials() {
    if (!DATA) return [];
    const q = searchQuery.trim().toLowerCase();
    return DATA.materials.filter((item) => {
      if (selectedCategory !== "全部" && item.category !== selectedCategory) return false;
      if (selectedSubCategory !== "全部" && item.subCategory !== selectedSubCategory) return false;
      if (selectedMood !== "全部" && !item.moods.includes(selectedMood)) return false;
      if (onlyFav && !state.favorites.includes(item.id)) return false;
      if (hideMastered && state.mastered.includes(item.id)) return false;
      if (q) {
        const hay = `${item.text} ${item.note} ${item.category} ${item.subCategory} ${item.moods.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderFilterChips() {
    if (!DATA) return;
    const categories = ["全部", ...new Set(DATA.materials.map((m) => m.category))];
    const catContainer = document.getElementById("categoryChips");
    catContainer.innerHTML = categories
      .map((c) => `<button class="chip ${selectedCategory === c ? "active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`)
      .join("");

    catContainer.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedCategory = btn.dataset.cat;
        selectedSubCategory = "全部";
        renderFilterChips();
        renderMaterials();
      });
    });

    const subPool = selectedCategory === "全部"
      ? DATA.materials
      : DATA.materials.filter((m) => m.category === selectedCategory);
    const subCats = ["全部", ...new Set(subPool.map((m) => m.subCategory))];
    const subContainer = document.getElementById("subCategoryChips");
    subContainer.innerHTML = subCats
      .map((s) => `<button class="chip indigo ${selectedSubCategory === s ? "active" : ""}" data-sub="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
      .join("");

    subContainer.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSubCategory = btn.dataset.sub;
        renderFilterChips();
        renderMaterials();
      });
    });

    const moods = ["全部", ...new Set(DATA.materials.flatMap((m) => m.moods))];
    const moodContainer = document.getElementById("moodChips");
    moodContainer.innerHTML = moods
      .map((m) => `<button class="chip ${selectedMood === m ? "active" : ""}" data-mood="${escapeHtml(m)}">${escapeHtml(m)}</button>`)
      .join("");

    moodContainer.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedMood = btn.dataset.mood;
        renderFilterChips();
        renderMaterials();
      });
    });

    const tipBanner = document.getElementById("categoryTipBanner");
    if (selectedCategory !== "全部" && DATA.categoryTips[selectedCategory]) {
      const tip = DATA.categoryTips[selectedCategory];
      tipBanner.innerHTML = `<strong>📌 ${escapeHtml(tip.title)}</strong><ul>${tip.bullets
        .map((b) => `<li>${escapeHtml(b)}</li>`)
        .join("")}</ul>`;
      tipBanner.classList.remove("hidden");
    } else {
      tipBanner.classList.add("hidden");
    }
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text);
    const q = query.trim();
    if (!q) return safe;
    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return safe.replace(new RegExp(`(${escapedQ})`, "gi"), "<mark>$1</mark>");
  }

  function renderMaterials() {
    if (!DATA) return;
    const list = getFilteredMaterials();
    document.getElementById("resultCount").textContent = `顯示 ${list.length} / ${DATA.materials.length} 條素材`;
    const grid = document.getElementById("materialGrid");

    if (list.length === 0) {
      grid.innerHTML = `<div class="empty-state">找不到符合條件的描寫素材，試著調整搜尋關鍵字或重設篩選條件。</div>`;
      return;
    }

    grid.innerHTML = list
      .map((item) => {
        const isFav = state.favorites.includes(item.id);
        const isMastered = state.mastered.includes(item.id);
        return `
          <article class="mat-card ${isMastered ? "mastered" : ""}" data-id="${item.id}">
            <div>
              <div class="mat-meta">
                <div class="mat-tags">
                  <span class="tag tag-cat">${escapeHtml(item.subCategory)}</span>
                  ${item.moods.map((m) => `<span class="tag tag-mood">${escapeHtml(m)}</span>`).join("")}
                </div>
              </div>
              <p class="mat-text" style="margin-top:10px;">${highlightText(item.text, searchQuery)}</p>
            </div>
            <div>
              <div class="mat-note">💡 ${escapeHtml(item.note)}</div>
              <div class="mat-actions" style="margin-top:10px;">
                <div>
                  <button class="action-btn ${isFav ? "fav-active" : ""}" data-act="fav">${isFav ? "★ 已收藏" : "☆ 收藏"}</button>
                  <button class="action-btn ${isMastered ? "master-active" : ""}" data-act="master">${isMastered ? "✓ 已熟記" : "標記熟記"}</button>
                </div>
                <button class="action-btn" data-act="copy">📋 複製</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll(".mat-card").forEach((card) => {
      const id = card.dataset.id;
      const item = DATA.materials.find((m) => m.id === id);

      card.querySelector('[data-act="fav"]').addEventListener("click", () => {
        if (state.favorites.includes(id)) {
          state.favorites = state.favorites.filter((x) => x !== id);
        } else {
          state.favorites.push(id);
        }
        saveState();
        updateProgressBar();
        renderMaterials();
      });

      card.querySelector('[data-act="master"]').addEventListener("click", () => {
        if (state.mastered.includes(id)) {
          state.mastered = state.mastered.filter((x) => x !== id);
        } else {
          state.mastered.push(id);
        }
        saveState();
        updateProgressBar();
        renderMaterials();
      });

      card.querySelector('[data-act="copy"]').addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(item.text);
          showToast("已複製金句到剪貼簿");
        } catch {
          showToast("請手動選取複製");
        }
      });
    });
  }

  function initLibraryControls() {
    const searchInput = document.getElementById("searchInput");
    const clearBtn = document.getElementById("clearSearchBtn");

    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      clearBtn.classList.toggle("hidden", !searchQuery);
      renderMaterials();
    });

    clearBtn.addEventListener("click", () => {
      searchQuery = "";
      searchInput.value = "";
      clearBtn.classList.add("hidden");
      renderMaterials();
    });

    const favBtn = document.getElementById("onlyFavBtn");
    favBtn.addEventListener("click", () => {
      onlyFav = !onlyFav;
      favBtn.classList.toggle("active", onlyFav);
      renderMaterials();
    });

    const hideBtn = document.getElementById("hideMasteredBtn");
    hideBtn.addEventListener("click", () => {
      hideMastered = !hideMastered;
      hideBtn.classList.toggle("active", hideMastered);
      renderMaterials();
    });
  }

  // ==================== TAB 2: 骨架與邏輯拆解 ====================
  function renderCompare() {
    if (!DATA) return;
    const item = DATA.comparisons[activeCmp];
    document.getElementById("compareContent").innerHTML = `
      <div class="cmp-pair">
        <div class="cmp-bad"><strong>❌ 平庸靜態寫法：</strong>${escapeHtml(item.bad)}</div>
        <div class="cmp-good"><strong>✅ 筆記動態寫法：</strong>${escapeHtml(item.good)}</div>
        <div class="cmp-why"><strong>拆解邏輯：</strong>${escapeHtml(item.why)}</div>
      </div>
    `;
  }

  function renderMoodMatrix() {
    if (!DATA) return;
    const btns = document.getElementById("moodMatrixBtns");
    btns.innerHTML = DATA.moodMatrix
      .map((m, idx) => `<button class="mx-btn ${idx === activeMoodMx ? "active" : ""}" data-idx="${idx}">${escapeHtml(m.mood)}</button>`)
      .join("");

    btns.querySelectorAll(".mx-btn").forEach((b) => {
      b.addEventListener("click", () => {
        activeMoodMx = Number(b.dataset.idx);
        renderMoodMatrix();
      });
    });

    const cur = DATA.moodMatrix[activeMoodMx];
    document.getElementById("moodMatrixResult").innerHTML = `
      <div><strong>🌅 時段選擇：</strong>${escapeHtml(cur.time)}</div>
      <div style="margin-top:6px;"><strong>🌦️ 天氣搭配：</strong>${escapeHtml(cur.weather)}</div>
      <div style="margin-top:6px;"><strong>🌿 季節物候：</strong>${escapeHtml(cur.season)}</div>
      <div style="margin-top:6px;"><strong>🏙️ 場景選材：</strong>${escapeHtml(cur.scene)}</div>
      <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);color:var(--indigo);"><strong>✍️ 寫作提示：</strong>${escapeHtml(cur.tip)}</div>
    `;
  }

  function renderEchoPairs() {
    if (!DATA) return;
    const grid = document.getElementById("echoGrid");
    grid.innerHTML = DATA.echoPairs
      .map(
        (p) => `
        <article class="echo-card">
          <div class="echo-title">
            <h4>${escapeHtml(p.title)}</h4>
          </div>
          <div class="echo-part echo-open">
            <span class="echo-label">【開首・負面定調】</span>
            ${escapeHtml(p.open)}
          </div>
          <div class="echo-part echo-close">
            <span class="echo-label">【結尾・景變情轉】</span>
            ${escapeHtml(p.close)}
          </div>
        </article>
      `
      )
      .join("");
  }

  function initSkeletonControls() {
    document.querySelectorAll(".cmp-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCmp = Number(btn.dataset.cmp);
        document.querySelectorAll(".cmp-btn").forEach((b) => b.classList.toggle("active", b === btn));
        renderCompare();
      });
    });
  }

  // ==================== TAB 3: 三階漸進式挖空測試 ====================
  function getTargetPassages() {
    if (!DATA) return [];
    if (activePassageFilter === "all") return DATA.clozePassages;
    const idx = Number(activePassageFilter);
    return DATA.clozePassages.filter((p) => p.id === idx);
  }

  function renderCloze() {
    if (!DATA) return;
    const container = document.getElementById("clozeContainer");
    const passages = getTargetPassages();
    const isGraded = gradedStage === activeStage;

    if (activeStage === 1 || activeStage === 2) {
      container.innerHTML = passages
        .map((p) => {
          const segments = activeStage === 1 ? p.stage1 : p.stage2;
          const bodyHtml = segments
            .map((seg) => {
              if (seg.type === "text") return escapeHtml(seg.val);
              const savedVal = state.clozeInputs[activeStage][seg.id] || "";
              const acceptable = (seg.accept || [seg.answer]).map(normalizeText);
              const userNorm = normalizeText(savedVal);
              const isCorrect = userNorm !== "" && acceptable.includes(userNorm);

              let cls = "blank-input";
              if (activeStage === 2) cls += " stage2-input";
              if (isGraded) cls += isCorrect ? " correct" : " wrong";

              const widthCh = activeStage === 1 ? Math.max(seg.answer.length * 2 + 2, 5) : Math.max(seg.answer.length * 1.6 + 4, 16);
              const hintHtml = showHints ? `<span class="hint-tag">${escapeHtml(seg.pos)}：${escapeHtml(seg.hint)}</span>` : "";
              const corrHtml =
                (isGraded && !isCorrect) || revealedStage
                  ? `<span class="answer-correction">✓ ${escapeHtml(seg.answer)}</span>`
                  : "";

              return `<span class="blank-wrap">
                <span class="blank-num">(${seg.id})</span>
                <input type="text" class="${cls}" data-blank-id="${seg.id}" value="${escapeHtml(savedVal)}" style="width:${widthCh}ch" autocomplete="off" />
                ${hintHtml}${corrHtml}
              </span>`;
            })
            .join("");

          return `
            <section class="cloze-passage-card">
              <div class="passage-head">
                <h3 class="passage-title">${escapeHtml(p.title)}</h3>
                <span class="passage-logic-pill">骨架：${escapeHtml(p.logicTag)}</span>
              </div>
              <div class="passage-body">${bodyHtml}</div>
            </section>
          `;
        })
        .join("");

      const inputs = Array.from(container.querySelectorAll(".blank-input"));
      inputs.forEach((inp, idx) => {
        inp.addEventListener("input", () => {
          state.clozeInputs[activeStage][inp.dataset.blankId] = inp.value;
          saveState();
        });
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (inputs[idx + 1]) inputs[idx + 1].focus();
          }
        });
      });

      document.getElementById("gradeBtn").textContent = "✅ 立即批改並計分";
      document.getElementById("revealAllBtn").textContent = revealedStage ? "🙈 隱藏參考答案" : "👀 顯示參考答案";
    } else {
      container.innerHTML = passages
        .map((p) => {
          const savedText = state.clozeInputs[3][p.id] || "";
          const checks = state.stage3Checks[p.id] || {};
          const showModel = revealedStage || gradedStage === 3;
          return `
            <section class="cloze-passage-card">
              <div class="passage-head">
                <h3 class="passage-title">${escapeHtml(p.title)}</h3>
                <span class="passage-logic-pill">高階：只留首句，全段展開</span>
              </div>
              <div class="stage3-lead">【首句提示】${escapeHtml(p.stage3.firstSentence)}</div>
              ${showHints ? `<div class="stage3-skeleton-hint">💡 邏輯骨架提示：${escapeHtml(p.stage3.skeletonHint)}</div>` : ""}
              <textarea class="stage3-textarea" data-p3-id="${p.id}" placeholder="請承接上方首句，自行默寫或改寫完成整段景物烘托描寫……">${escapeHtml(savedText)}</textarea>
              ${
                showModel
                  ? `
                  <div class="stage3-review">
                    <div class="stage3-model"><strong>📖 筆記範文對照：</strong>${escapeHtml(p.fullText)}</div>
                    <div style="font-size:0.84rem;font-weight:700;margin-bottom:6px;color:var(--indigo);">自我批改檢核（勾選符合項目以計算得分）：</div>
                    <div class="rubric-list">
                      ${p.stage3.rubric
                        .map(
                          (r, rIdx) => `
                          <label class="rubric-item">
                            <input type="checkbox" data-rubric-pid="${p.id}" data-rubric-idx="${rIdx}" ${checks[rIdx] ? "checked" : ""} />
                            <span>${escapeHtml(r)}</span>
                          </label>
                        `
                        )
                        .join("")}
                    </div>
                  </div>
                `
                  : ""
              }
            </section>
          `;
        })
        .join("");

      container.querySelectorAll(".stage3-textarea").forEach((ta) => {
        ta.addEventListener("input", () => {
          state.clozeInputs[3][ta.dataset.p3Id] = ta.value;
          saveState();
        });
      });

      container.querySelectorAll("[data-rubric-pid]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const pid = cb.dataset.rubricPid;
          const rIdx = cb.dataset.rubricIdx;
          if (!state.stage3Checks[pid]) state.stage3Checks[pid] = {};
          state.stage3Checks[pid][rIdx] = cb.checked;
          saveState();
          computeStage3Score();
        });
      });

      document.getElementById("gradeBtn").textContent = "📋 展開範文與自評檢核";
      document.getElementById("revealAllBtn").textContent = revealedStage ? "🙈 隱藏範文對照" : "👀 顯示範文對照";
    }
  }

  function computeStage3Score() {
    const passages = getTargetPassages();
    let totalChecks = 0;
    let checkedCount = 0;
    passages.forEach((p) => {
      p.stage3.rubric.forEach((_, idx) => {
        totalChecks++;
        if (state.stage3Checks[p.id] && state.stage3Checks[p.id][idx]) checkedCount++;
      });
    });
    const pct = totalChecks ? Math.round((checkedCount / totalChecks) * 100) : 0;
    if (activePassageFilter === "all") {
      if (state.bestScores[3] === null || pct > state.bestScores[3]) {
        state.bestScores[3] = pct;
        saveState();
        updateProgressBar();
      }
    }
    document.getElementById("clozeSummary").innerHTML = `第三階自評結果：達成 <strong>${checkedCount} / ${totalChecks}</strong> 項檢核要點（<strong>${pct}%</strong>）。`;
  }

  function gradeCurrentStage() {
    if (activeStage === 3) {
      gradedStage = 3;
      revealedStage = true;
      renderCloze();
      computeStage3Score();
      return;
    }

    const passages = getTargetPassages();
    let total = 0;
    let correct = 0;

    passages.forEach((p) => {
      const segs = activeStage === 1 ? p.stage1 : p.stage2;
      segs.forEach((seg) => {
        if (seg.type !== "blank") return;
        total++;
        const userVal = normalizeText(state.clozeInputs[activeStage][seg.id] || "");
        const acceptable = (seg.accept || [seg.answer]).map(normalizeText);
        if (userVal !== "" && acceptable.includes(userVal)) correct++;
      });
    });

    const pct = total ? Math.round((correct / total) * 100) : 0;
    gradedStage = activeStage;

    if (activePassageFilter === "all") {
      if (state.bestScores[activeStage] === null || pct > state.bestScores[activeStage]) {
        state.bestScores[activeStage] = pct;
        saveState();
        updateProgressBar();
      }
    }

    const encouragement =
      pct >= 85
        ? "表現極佳！可以挑戰下一階！"
        : pct >= 60
        ? "掌握不錯，紅框部分對照記憶後可再重練一次。"
        : "建議先打開「💡 顯示詞性／首字提示」或回素材庫溫習後再測。";

    document.getElementById("clozeSummary").innerHTML = `批改結果：答對 <strong>${correct} / ${total}</strong> 題（<strong>${pct}%</strong>）— ${encouragement}`;
    renderCloze();
  }

  function initClozeControls() {
    document.querySelectorAll(".stage-card").forEach((card) => {
      card.addEventListener("click", () => {
        activeStage = Number(card.dataset.stage);
        gradedStage = null;
        revealedStage = false;
        document.querySelectorAll(".stage-card").forEach((c) => c.classList.toggle("active", c === card));
        document.getElementById("clozeSummary").textContent =
          activeStage === 3
            ? "寫完段落後點擊「展開範文與自評檢核」，逐項對照檢查。"
            : "填寫完成後，點擊「立即批改並計分」查看結果。";
        renderCloze();
      });
    });

    document.querySelectorAll("#passageFilter .filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        activePassageFilter = pill.dataset.passage;
        gradedStage = null;
        document.querySelectorAll("#passageFilter .filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
        renderCloze();
      });
    });

    const hintBtn = document.getElementById("toggleHintsBtn");
    hintBtn.addEventListener("click", () => {
      showHints = !showHints;
      hintBtn.classList.toggle("active", showHints);
      hintBtn.textContent = showHints ? "💡 隱藏詞性／首字提示" : "💡 顯示詞性／首字提示";
      renderCloze();
    });

    document.getElementById("resetStageBtn").addEventListener("click", () => {
      if (activeStage === 3) {
        state.clozeInputs[3] = {};
        state.stage3Checks = {};
      } else {
        state.clozeInputs[activeStage] = {};
      }
      gradedStage = null;
      revealedStage = false;
      saveState();
      renderCloze();
      document.getElementById("clozeSummary").textContent = "已清空本階作答，請重新作答。";
    });

    document.getElementById("revealAllBtn").addEventListener("click", () => {
      revealedStage = !revealedStage;
      renderCloze();
    });

    document.getElementById("gradeBtn").addEventListener("click", gradeCurrentStage);
  }

  // ==================== 隨機閃卡抽背 Modal ====================
  function openFlashcard() {
    if (!DATA) return;
    const filtered = getFilteredMaterials();
    flashcardPool = [...(filtered.length > 0 ? filtered : DATA.materials)].sort(() => Math.random() - 0.5);
    flashcardIdx = 0;
    flashcardFlipped = false;
    document.getElementById("flashcardModal").classList.remove("hidden");
    renderFlashcard();
  }

  function renderFlashcard() {
    const item = flashcardPool[flashcardIdx];
    const isMastered = state.mastered.includes(item.id);
    document.getElementById("fcMeta").innerHTML = `
      <span class="tag tag-cat">${escapeHtml(item.category)}・${escapeHtml(item.subCategory)}</span>
      ${item.moods.map((m) => `<span class="tag tag-mood">${escapeHtml(m)}</span>`).join("")}
      <span style="margin-left:auto;font-size:0.78rem;color:var(--text-soft);">${flashcardIdx + 1} / ${flashcardPool.length}</span>
    `;
    document.getElementById("fcPrompt").textContent = `【情境提示】請試著用「${item.subCategory}」烘托「${item.moods.join("、")}」之心境（技法：${item.note}）`;
    const ansEl = document.getElementById("fcAnswer");
    ansEl.textContent = item.text;
    ansEl.classList.toggle("hidden", !flashcardFlipped);
    document.getElementById("fcFlipBtn").textContent = flashcardFlipped ? "🙈 收起原句" : "👀 翻面看原句";
    document.getElementById("fcMasterBtn").textContent = isMastered ? "✓ 已熟記（點擊取消）" : "✓ 標記已熟記";
  }

  function initFlashcardModal() {
    document.getElementById("flashcardBtn").addEventListener("click", openFlashcard);
    const close = () => document.getElementById("flashcardModal").classList.add("hidden");
    document.getElementById("closeFlashcardBtn").addEventListener("click", close);
    document.getElementById("flashcardBackdrop").addEventListener("click", close);

    const flip = () => {
      flashcardFlipped = !flashcardFlipped;
      renderFlashcard();
    };
    document.getElementById("fcFlipBtn").addEventListener("click", flip);
    document.getElementById("fcCard").addEventListener("click", flip);

    document.getElementById("fcNextBtn").addEventListener("click", () => {
      flashcardIdx = (flashcardIdx + 1) % flashcardPool.length;
      flashcardFlipped = false;
      renderFlashcard();
    });

    document.getElementById("fcMasterBtn").addEventListener("click", () => {
      const item = flashcardPool[flashcardIdx];
      if (state.mastered.includes(item.id)) {
        state.mastered = state.mastered.filter((x) => x !== item.id);
      } else {
        state.mastered.push(item.id);
      }
      saveState();
      updateProgressBar();
      renderFlashcard();
      renderMaterials();
    });
  }

  function renderAll() {
    renderFilterChips();
    renderMaterials();
    renderCompare();
    renderMoodMatrix();
    renderEchoPairs();
    renderCloze();
    updateProgressBar();
  }

  // ==================== 啟動 ====================
  initLockScreen();
})();

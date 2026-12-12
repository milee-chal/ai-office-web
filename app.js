/* AI 비서실 대시보드 — 순수 JavaScript.
 * 비밀값 없음. config.js에는 클라이언트 ID와 Render 주소만 둔다.
 * 세션 토큰은 sessionStorage에만 저장한다.
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var BASE = String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var TOKEN_KEY = "ai_office_token";
  var EMAIL_KEY = "ai_office_email";
  var TARGET_KEY = "ai_office_target";
  var MODE_KEY = "ai_office_room_mode";
  var TURNS_KEY = "ai_office_room_turns";

  var POLL_ORDERS_MS = 25000;
  var POLL_ROOM_MS = 28000;

  var NAMES = { me: "나", pickle: "피클 AI", muse: "메타 유즈" };
  var AVATARS = { me: "🙂", pickle: "🥒", muse: "🎧" };

  var state = {
    tab: "orders",
    target: sessionStorage.getItem(TARGET_KEY) || "muse",
    mode: sessionStorage.getItem(MODE_KEY) === "meeting" ? "meeting" : "single",
    turns: parseInt(sessionStorage.getItem(TURNS_KEY) || "4", 10) || 4,
    feed: [],
    lastSync: null,
    tidy: false,
    busy: false,
  };

  var $ = function (id) {
    return document.getElementById(id);
  };

  var loginView = $("login-view");
  var appView = $("app-view");
  var loginMessage = $("login-message");
  var userEmail = $("user-email");
  var answersEl = $("answers");
  var orderInput = $("order-input");
  var orderStatus = $("order-status");
  var chatEl = $("chat");
  var roomInput = $("room-input");
  var roomStatus = $("room-status");
  var modeHint = $("mode-hint");
  var turnPills = $("turn-pills");
  var undoButton = $("undo");

  var ordersTimer = null;
  var roomTimer = null;
  var gsiRendered = false;

  /* ------------------------------------------------------------ 오류·API */
  function AppError(code, message) {
    this.code = code;
    this.message = message;
  }
  AppError.prototype = Object.create(Error.prototype);

  function api(path, options) {
    options = options || {};
    var method = options.method || "GET";
    var timeout = options.timeout || 65000;
    if (!BASE) {
      return Promise.reject(new AppError("config", "config.js에 RELAY_BASE_URL을 넣어 주세요."));
    }
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, timeout);
    var headers = { Accept: "application/json" };
    if (options.auth !== false) {
      var token = sessionStorage.getItem(TOKEN_KEY);
      if (token) headers.Authorization = "Bearer " + token;
    }
    var payload;
    if (options.body !== undefined && options.body !== null) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(options.body);
    }
    return fetch(BASE + path, {
      method: method,
      headers: headers,
      body: payload,
      signal: controller.signal,
    })
      .then(
        function (response) {
          clearTimeout(timer);
          return response.text().then(function (text) {
            var data = null;
            try {
              data = text ? JSON.parse(text) : null;
            } catch (error) {
              data = null;
            }
            if (response.status === 401 && options.auth !== false) {
              signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
              throw new AppError("unauthorized", "세션이 만료됐어요.");
            }
            if (!response.ok) {
              var detail =
                data && typeof data.detail === "string" ? data.detail : "요청을 처리하지 못했어요.";
              var failure = new AppError("http", detail);
              failure.status = response.status;
              failure.retryAfter = response.headers.get("Retry-After");
              throw failure;
            }
            return data || {};
          });
        },
        function () {
          clearTimeout(timer);
          throw new AppError("network", "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
        }
      );
  }

  function describeError(error) {
    if (!error) return "알 수 없는 오류가 생겼어요.";
    if (error.code === "network") {
      return "서버를 깨우는 중일 수 있어요(무료 플랜은 첫 요청이 30초쯤). 잠시 뒤 다시 시도해 주세요.";
    }
    if (error.status === 429) {
      return "잠깐 쉬어야 해요" + (error.retryAfter ? " (" + error.retryAfter + "초 뒤)" : "");
    }
    if (error.status === 403) return "허용된 계정이 아니에요.";
    if (error.status === 422) return "내용을 확인해 주세요.";
    return error.message || "요청을 처리하지 못했어요.";
  }

  /* ------------------------------------------------------------- 로그인 */
  function setLoginMessage(text) {
    loginMessage.textContent = text || "";
  }

  function waitForGoogle(attempts) {
    return new Promise(function (resolve, reject) {
      var left = attempts || 60;
      var tick = function () {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve();
          return;
        }
        left -= 1;
        if (left <= 0) {
          reject(new AppError("gis", "Google 로그인을 불러오지 못했어요."));
          return;
        }
        setTimeout(tick, 250);
      };
      tick();
    });
  }

  function startLoginGate() {
    if (!CLIENT_ID || CLIENT_ID.indexOf("YOUR_") === 0) {
      setLoginMessage("config.js의 GOOGLE_CLIENT_ID를 먼저 채워 주세요.");
      return;
    }
    if (gsiRendered) return;
    waitForGoogle()
      .then(function () {
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: onCredential,
          ux_mode: "popup",
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        gsiRendered = true;
        window.google.accounts.id.renderButton($("gsi-button"), {
          type: "standard",
          theme: "filled_black",
          size: "large",
          text: "signin_with",
          shape: "pill",
          locale: "ko",
          width: 280,
        });
      })
      .catch(function (error) {
        setLoginMessage(describeError(error));
      });
  }

  function onCredential(response) {
    if (!response || !response.credential) {
      setLoginMessage("로그인 응답을 받지 못했어요.");
      return;
    }
    setLoginMessage("확인 중…");
    api("/api/auth/google", { method: "POST", auth: false, body: { id_token: response.credential } })
      .then(function (data) {
        sessionStorage.setItem(TOKEN_KEY, data.token);
        sessionStorage.setItem(EMAIL_KEY, data.email || "");
        setLoginMessage("");
        enterApp();
      })
      .catch(function (error) {
        setLoginMessage(describeError(error));
      });
  }

  function signOut(message) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    stopPolling();
    appView.hidden = true;
    loginView.hidden = false;
    state.feed = [];
    if (message) setLoginMessage(message);
  }

  function enterApp() {
    userEmail.textContent = sessionStorage.getItem(EMAIL_KEY) || "";
    loginView.hidden = true;
    appView.hidden = false;
    applyTarget();
    applyMode();
    switchTab(state.tab);
    refreshOrders();
    refreshRoom();
    startPolling();
  }

  /* ---------------------------------------------------------------- 탭 */
  function switchTab(tab) {
    state.tab = tab === "room" ? "room" : "orders";
    var tabs = document.querySelectorAll(".tab");
    for (var i = 0; i < tabs.length; i += 1) {
      var isActive = tabs[i].getAttribute("data-tab") === state.tab;
      tabs[i].classList.toggle("active", isActive);
      tabs[i].setAttribute("aria-selected", isActive ? "true" : "false");
    }
    $("tab-orders").hidden = state.tab !== "orders";
    $("tab-room").hidden = state.tab !== "room";
  }

  /* --------------------------------------------------------- 폴링 공통 */
  function startPolling() {
    stopPolling();
    ordersTimer = setInterval(function () {
      if (!document.hidden && state.tab === "orders") refreshOrders();
    }, POLL_ORDERS_MS);
    roomTimer = setInterval(function () {
      if (!document.hidden && state.tab === "room") refreshRoom();
    }, POLL_ROOM_MS);
  }

  function stopPolling() {
    if (ordersTimer) clearInterval(ordersTimer);
    if (roomTimer) clearInterval(roomTimer);
    ordersTimer = null;
    roomTimer = null;
  }

  function stamp() {
    var now = new Date();
    return (
      ("0" + now.getHours()).slice(-2) + ":" + ("0" + now.getMinutes()).slice(-2)
    );
  }

  function refreshOrders() {
    return api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.feed = data.items || [];
        state.lastSync = new Date();
        renderOrders();
        var doneIds = state.feed
          .filter(function (item) {
            return !item.meeting_id && item.status === "done" && item.reply && !item.acked;
          })
          .map(function (item) {
            return item.id;
          });
        if (doneIds.length) {
          return api("/api/muse-chat/ack", { method: "POST", body: { ids: doneIds } }).then(
            function () {
              doneIds.forEach(function (id) {
                var item = state.feed.filter(function (entry) {
                  return entry.id === id;
                })[0];
                if (item) item.acked = true;
              });
            }
          );
        }
        return null;
      })
      .catch(function (error) {
        if (orderStatus && state.tab === "orders") {
          orderStatus.textContent = describeError(error);
        }
      });
  }

  function refreshRoom() {
    return api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.feed = data.items || [];
        state.lastSync = new Date();
        renderRoom();
        var waiting = state.feed.filter(function (item) {
          return item.status === "pending";
        }).length;
        if (waiting) {
          roomStatus.textContent = "다음 답변을 기다려요 · " + stamp() + " 동기화";
        } else {
          roomStatus.textContent = "새 소식 없음 · 28초마다 새로 고침 (" + stamp() + ")";
        }
      })
      .catch(function (error) {
        if (roomStatus && state.tab === "room") roomStatus.textContent = describeError(error);
      });
  }

  /* ------------------------------------------------------------ 요소 생성 */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var time = ("0" + date.getHours()).slice(-2) + ":" + ("0" + date.getMinutes()).slice(-2);
    var now = new Date();
    var sameDay = date.toDateString() === now.toDateString();
    if (sameDay) return time;
    return date.getMonth() + 1 + "/" + date.getDate() + " " + time;
  }

  function sourceLabel(source) {
    if (source === "pickle") return "피클 AI";
    return "메타 유즈";
  }

  /* --------------------------------------------------- 탭 1: 비서실 지시 */
  function renderOrders() {
    var singles = state.feed.filter(function (item) {
      return !item.meeting_id;
    });
    answersEl.replaceChildren();

    if (!singles.length) {
      var empty = el("div", "empty");
      empty.append(el("p", "empty-title", "아직 지시가 없어요"));
      empty.append(el("p", "hint", "위에서 대상을 고르고 1회 질문을 보내 보세요."));
      answersEl.append(empty);
      return;
    }

    singles
      .slice()
      .reverse()
      .forEach(function (item) {
        var card = el("div", "answer-card");
        var head = el("div", "answer-head");
        head.append(el("span", "chip", "→ " + sourceLabel(item.source)));
        head.append(el("span", "time", formatTime(item.created_at)));
        card.append(head);
        card.append(el("p", "answer-q", item.message));
        if (item.reply) {
          card.append(el("p", "answer-a", item.reply));
          card.append(el("p", "time", "답변 " + formatTime(item.replied_at)));
        } else {
          card.append(el("p", "answer-wait", "답변을 기다리는 중 · 25초마다 확인해요"));
        }
        answersEl.append(card);
      });
  }

  function sendOrder() {
    var text = orderInput.value.trim();
    if (!text || state.busy) return;
    state.busy = true;
    orderStatus.textContent = "보내는 중…";
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: text, target: state.target, meeting_turns: 1 },
    })
      .then(function () {
        orderInput.value = "";
        orderStatus.textContent = "보냈어요 · 답변을 기다려요";
        return refreshOrders();
      })
      .catch(function (error) {
        orderStatus.textContent = describeError(error);
      })
      .then(function () {
        state.busy = false;
      });
  }

  function applyTarget() {
    if (state.target !== "pickle") state.target = "muse";
    sessionStorage.setItem(TARGET_KEY, state.target);
    var buttons = document.querySelectorAll("#target-select .seg");
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].classList.toggle("active", buttons[i].getAttribute("data-target") === state.target);
    }
    orderInput.placeholder =
      state.target === "pickle"
        ? "피클 AI에게 한 번 물어보기 (예: 이 일정 다음 주로 옮길까?)"
        : "메타 유즈에게 한 번 물어보기 (예: 학부모 상담 안내 문구를 3줄로 다듬어 줘)";
  }

  /* ------------------------------------------------- 탭 2: 에이전트 채팅방 */
  function appendBubble(who, text, badge) {
    var row = el("div", "row " + (who === "me" ? "right" : "left") + " " + who);
    var avatar = el("div", "avatar", AVATARS[who] || "🙂");
    var body = el("div", "bubble-body");
    body.append(el("span", "name", NAMES[who] || who));
    var bubble = el("div", "bubble");
    if (badge) bubble.append(el("span", "badge", badge));
    bubble.append(el("div", "text", text));
    body.append(bubble);
    if (who === "me") {
      row.append(body);
      row.append(avatar);
    } else {
      row.append(avatar);
      row.append(body);
    }
    chatEl.append(row);
  }

  function appendBadge(text) {
    chatEl.append(el("div", "relay-badge", text));
  }

  function appendWaiting() {
    var row = el("div", "row left pending-row");
    row.append(el("div", "typing", "답변을 기다려요…"));
    chatEl.append(row);
  }

  function stripHeader(message) {
    return String(message || "")
      .replace(/^\[자동 회의\s*\d+\/\d+\]\s*주제:\s*/, "")
      .replace(/\n+[\s\S]*$/, "")
      .trim();
  }

  function renderRoom() {
    var nearBottom =
      chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 120 || !chatEl.children.length;
    chatEl.replaceChildren();
    if (state.tidy) {
      chatEl.append(
        el("p", "tidy-note", "화면만 정리했어요. '되돌리기'를 누르면 다시 보여요.")
      );
      return;
    }
    if (!state.feed.length) {
      var empty = el("div", "empty");
      empty.append(el("p", "empty-title", "대화방이 조용해요"));
      empty.append(
        el("p", "hint", "아래에서 1회 질문을 보내거나 자동 회의를 켜 보세요.")
      );
      chatEl.append(empty);
      return;
    }

    state.feed.forEach(function (item) {
      var meeting = !!item.meeting_id;
      var replyAuthor = item.source === "pickle" ? "pickle" : "muse";
      if (!meeting) {
        appendBubble("me", item.message);
        if (item.reply) appendBubble(replyAuthor, item.reply);
        else appendWaiting();
        return;
      }
      var turn = item.turn_index || 1;
      var max = item.max_turns || 1;
      if (turn === 1) {
        appendBubble("me", item.topic || stripHeader(item.message), "회의 " + turn + "/" + max);
      } else {
        appendBadge(
          "🤝 회의 " + turn + "/" + max + " · " + sourceLabel(item.source) + "에게 전달 중"
        );
      }
      if (item.reply) {
        appendBubble(replyAuthor, item.reply, "회의 " + turn + "/" + max);
      } else {
        appendWaiting();
      }
      if (meeting && item.turns_left === 0 && item.status === "done") {
        appendBadge("✅ 회의 " + turn + "/" + max + " 마지막 턴 · 회의 종료");
      }
    });
    if (nearBottom) chatEl.scrollTop = chatEl.scrollHeight;
  }

  function sendRoom(event) {
    if (event) event.preventDefault();
    var text = roomInput.value.trim();
    if (!text || state.busy) return;
    var meetingTurns = state.mode === "meeting" ? state.turns : 1;
    var body = { message: text, meeting_turns: meetingTurns };
    if (meetingTurns === 1) body.target = "muse";
    state.busy = true;
    roomStatus.textContent = "보내는 중…";
    var slowTimer = setTimeout(function () {
      roomStatus.textContent = "서버를 깨우는 중이에요 (무료 플랜은 첫 요청이 30초쯤 걸려요)";
    }, 8000);
    api("/api/muse-chat/send", { method: "POST", body: body })
      .then(function () {
        clearTimeout(slowTimer);
        roomInput.value = "";
        roomInput.style.height = "";
        state.tidy = false;
        undoButton.hidden = true;
        roomStatus.textContent =
          meetingTurns > 1
            ? meetingTurns + "턴 회의를 시작했어요 · 다음 답변을 기다려요"
            : "보냈어요 · 다음 답변을 기다려요";
        return refreshRoom();
      })
      .catch(function (error) {
        clearTimeout(slowTimer);
        roomStatus.textContent = describeError(error);
      })
      .then(function () {
        state.busy = false;
      });
  }

  function applyMode() {
    if (state.mode !== "meeting") state.mode = "single";
    sessionStorage.setItem(MODE_KEY, state.mode);
    var modes = document.querySelectorAll("#mode-toggle .mode");
    for (var i = 0; i < modes.length; i += 1) {
      modes[i].classList.toggle("active", modes[i].getAttribute("data-mode") === state.mode);
    }
    turnPills.hidden = state.mode !== "meeting";
    if ([4, 6, 8].indexOf(state.turns) === -1) state.turns = 4;
    sessionStorage.setItem(TURNS_KEY, String(state.turns));
    var pills = document.querySelectorAll("#turn-pills .pill");
    for (var j = 0; j < pills.length; j += 1) {
      pills[j].classList.toggle(
        "active",
        parseInt(pills[j].getAttribute("data-turns"), 10) === state.turns
      );
    }
    if (state.mode === "meeting") {
      var n = state.turns;
      var half = n / 2;
      modeHint.textContent =
        n % 2 === 0
          ? n + "턴 회의: 메타 유즈부터 시작해 유즈·피클이 " + half + "번씩 주고받아요."
          : n +
            "턴 회의: 유즈 " +
            Math.ceil(half) +
            "번, 피클 " +
            Math.floor(half) +
            "번 주고받아요.";
      roomInput.placeholder = "회의 주제를 적어 주세요 (예: 12월 학급 독서 행사 기획)";
    } else {
      modeHint.textContent = "한 번 묻고 한 번 답해요. 메타 유즈가 답합니다.";
      roomInput.placeholder = "질문을 입력하세요";
    }
  }

  /* ------------------------------------------------------------- 이벤트 */
  function bind() {
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.addEventListener("click", function () {
        switchTab(tab.getAttribute("data-tab"));
        if (state.tab === "orders") refreshOrders();
        if (state.tab === "room") refreshRoom();
      });
    });

    document.querySelectorAll("#target-select .seg").forEach(function (button) {
      button.addEventListener("click", function () {
        state.target = button.getAttribute("data-target");
        applyTarget();
      });
    });

    $("order-send").addEventListener("click", sendOrder);
    orderInput.addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendOrder();
    });

    document.querySelectorAll("#mode-toggle .mode").forEach(function (button) {
      button.addEventListener("click", function () {
        state.mode = button.getAttribute("data-mode") === "meeting" ? "meeting" : "single";
        applyMode();
      });
    });

    document.querySelectorAll("#turn-pills .pill").forEach(function (pill) {
      pill.addEventListener("click", function () {
        state.turns = parseInt(pill.getAttribute("data-turns"), 10) || 4;
        applyMode();
      });
    });

    $("room-form").addEventListener("submit", sendRoom);
    roomInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendRoom(event);
      }
    });
    roomInput.addEventListener("input", function () {
      roomInput.style.height = "auto";
      roomInput.style.height = Math.min(roomInput.scrollHeight, 120) + "px";
    });

    $("tidy").addEventListener("click", function () {
      state.tidy = true;
      undoButton.hidden = false;
      renderRoom();
    });
    undoButton.addEventListener("click", function () {
      state.tidy = false;
      undoButton.hidden = true;
      renderRoom();
    });

    $("logout").addEventListener("click", function () {
      signOut("");
      setLoginMessage("로그아웃했어요.");
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (state.tab === "orders") refreshOrders();
      else refreshRoom();
    });
  }

  /* --------------------------------------------------------------- 시작 */
  function boot() {
    bind();
    startLoginGate();
    var token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      signOut("");
      return;
    }
    api("/api/auth/me")
      .then(function () {
        enterApp();
      })
      .catch(function (error) {
        signOut(describeError(error));
        startLoginGate();
      });
  }

  boot();
})();

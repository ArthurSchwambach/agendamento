(() => {
  "use strict";

  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyDWand7p32n07jkQDHoXJFBxkp05UooXpE",
    authDomain: "agendamentovikings.firebaseapp.com",
    projectId: "agendamentovikings",
    storageBucket: "agendamentovikings.firebasestorage.app",
    messagingSenderId: "536488471750",
    appId: "1:536488471750:web:d1a8901428fd00e047fbc7",
  };

  const BARBER_WHATSAPP = "5527997563197";
  const DEFAULT_SLOTS = [
    "08:00", "09:00", "10:00", "11:00",
    "13:00", "14:00", "15:00", "16:00", "17:00", "18:00",
  ];

  firebase.initializeApp(FIREBASE_CONFIG);
  const db = firebase.firestore();

  // Estado da aplicação
  const state = {
    selectedDate: null,
    selectedTime: null,
    currentUser: null,
    reservaAtual: null,
    isAdmin: sessionStorage.getItem("vikings_admin") === "1",
    reservaEmModoAdmin: false,
    acaoConfirmacao: null,
    customSlots: [],
    horariosExistentesCriacao: {},
    busy: false,
  };

  let calendarioInput = null;
  let calendarioAdminInput = null;
  let dataCriacaoInput = null;

  // Utilitários de data (sempre em horário local — evita bug de fuso UTC)
  function formatFirestoreDate(date) {
    const d = new Date(date);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseFirestoreDate(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDisplayDate(dateStr) {
    const [y, m, d] = dateStr.split("-");
    return `${d}/${m}/${y}`;
  }

  function formatWeekday(dateStr) {
    const d = parseFirestoreDate(dateStr);
    const nome = d.toLocaleDateString("pt-BR", { weekday: "long" });
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }

  function formatTimeDisplay(timeStr) {
    return timeStr.endsWith(":00") ? `${timeStr.slice(0, 2)}h` : timeStr;
  }

  function addDays(dateStr, days) {
    const d = parseFirestoreDate(dateStr);
    d.setDate(d.getDate() + days);
    return formatFirestoreDate(d);
  }

  function formatNextDayLabel(dateStr) {
    const nextStr = addDays(dateStr, 1);
    const [, m, d] = nextStr.split("-");
    const weekday = parseFirestoreDate(nextStr).toLocaleDateString("pt-BR", {
      weekday: "long",
    });
    return `${d}/${m} - ${weekday} →`;
  }

  function atualizarBotoesProximoDia() {
    if (!state.selectedDate) return;
    const label = formatNextDayLabel(state.selectedDate);
    ["btn-next-horarios", "btn-next-admin", "btn-next-admin-criar"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.textContent = label;
    });
  }

  function avancarUmDia(contexto) {
    if (!state.selectedDate) return;
    const nextStr = addDays(state.selectedDate, 1);
    const nextDate = parseFirestoreDate(nextStr);
    state.selectedDate = nextStr;
    atualizarBotoesProximoDia();

    if (contexto === "horarios") {
      calendarioInput.setDate(nextDate, false);
      carregarHorariosDisponiveis();
    } else if (contexto === "admin") {
      calendarioAdminInput.setDate(nextDate, false);
      carregarHorariosAdmin();
    } else if (contexto === "admin-criar") {
      dataCriacaoInput.setDate(nextDate, false);
      carregarBotoesCriacao();
    }
  }

  function isPastSlot(dateStr, timeStr) {
    const todayStr = formatFirestoreDate(new Date());
    if (dateStr > todayStr) return false;
    if (dateStr < todayStr) return true;
    const [h, m] = timeStr.split(":").map(Number);
    const now = new Date();
    const slotDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    return slotDate.getTime() <= now.getTime();
  }

  function sortTimes(times) {
    return [...new Set(times)].sort((a, b) => a.localeCompare(b));
  }

  function generateUserId() {
    if (window.crypto && crypto.randomUUID) {
      return "user_" + crypto.randomUUID().slice(0, 12);
    }
    return "user_" + Math.random().toString(36).slice(2, 11);
  }

  function sanitizePhone(phone) {
    return String(phone || "").replace(/\D/g, "");
  }

  function normalizePhone(phone) {
    let digits = sanitizePhone(phone);
    if (digits.startsWith("55") && digits.length >= 12) {
      digits = digits.slice(2);
    }
    return digits;
  }

  function formatPhoneInput(value) {
    const digits = normalizePhone(value).slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  function buildWhatsAppUrl(phone, text) {
    const clean = sanitizePhone(phone);
    const full = clean.startsWith("55") ? clean : `55${clean}`;
    return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
  }

  function getSavedBookings() {
    try {
      return JSON.parse(localStorage.getItem("vikings_my_bookings") || "[]");
    } catch {
      return [];
    }
  }

  function saveBookingLocal(date, time) {
    const list = getSavedBookings();
    if (!list.some((b) => b.date === date && b.time === time)) {
      list.push({ date, time });
      localStorage.setItem("vikings_my_bookings", JSON.stringify(list));
    }
  }

  function removeBookingLocal(date, time) {
    const list = getSavedBookings().filter((b) => !(b.date === date && b.time === time));
    localStorage.setItem("vikings_my_bookings", JSON.stringify(list));
  }

  // Controle de Modais
  function abrirModal(id) {
    fecharModal();
    const modal = document.getElementById(id);
    const overlay = document.getElementById("modal-overlay");
    if (modal && overlay) {
      overlay.classList.remove("hidden");
      modal.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    }
  }

  function fecharModal() {
    document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
    const overlay = document.getElementById("modal-overlay");
    if (overlay) overlay.classList.add("hidden");
    document.body.style.overflow = "";
    state.acaoConfirmacao = null;
  }

  function mostrarMensagem(titulo, mensagem) {
    document.getElementById("mensagem-titulo").textContent = titulo;
    document.getElementById("mensagem-conteudo").textContent = mensagem;
    abrirModal("mensagem-modal");
  }

  function mostrarConfirmacao(titulo, mensagem, textoBotao, acao, isDanger = true) {
    document.getElementById("confirmacao-titulo").textContent = titulo;
    document.getElementById("confirmacao-mensagem").textContent = mensagem;
    const btn = document.getElementById("confirmacao-botao");
    btn.textContent = textoBotao || "Confirmar";
    btn.className = isDanger ? "btn btn-danger" : "btn btn-primary";
    abrirModal("confirmacao-modal");
    state.acaoConfirmacao = acao;
  }

  function confirmarAcao() {
    const fn = state.acaoConfirmacao;
    fecharModal();
    if (typeof fn === "function") fn();
  }

  function mostrarModalWhatsApp({ titulo, mensagem, resumoLinhas, textoBotao, url }) {
    document.getElementById("whatsapp-titulo").textContent = titulo;
    document.getElementById("whatsapp-mensagem").textContent = mensagem;

    const resumoEl = document.getElementById("whatsapp-resumo");
    resumoEl.innerHTML = "";
    if (resumoLinhas && resumoLinhas.length > 0) {
      resumoLinhas.forEach(([label, val]) => {
        const row = document.createElement("div");
        row.className = "info-row";
        const span = document.createElement("span");
        span.textContent = label;
        const strong = document.createElement("strong");
        strong.textContent = val;
        row.append(span, strong);
        resumoEl.appendChild(row);
      });
      resumoEl.classList.remove("hidden");
    } else {
      resumoEl.classList.add("hidden");
    }

    const link = document.getElementById("whatsapp-link");
    link.textContent = textoBotao || "Enviar no WhatsApp";
    link.href = url;
    abrirModal("whatsapp-modal");
  }

  // Navegação
  function mostrarPagina(pagina) {
    fecharModal();
    const views = [
      "pagina-inicial",
      "pagina-horarios",
      "pagina-minhas-reservas",
      "pagina-admin",
      "pagina-admin-criar",
    ];
    views.forEach((id) => document.getElementById(id).classList.add("hidden"));

    const hoje = new Date();
    state.selectedDate = formatFirestoreDate(hoje);
    atualizarBotoesProximoDia();

    if (pagina === "inicial") {
      document.getElementById("pagina-inicial").classList.remove("hidden");
    } else if (pagina === "horarios") {
      calendarioInput.setDate(hoje, false);
      document.getElementById("pagina-horarios").classList.remove("hidden");
      carregarHorariosDisponiveis();
    } else if (pagina === "minhas-reservas") {
      document.getElementById("pagina-minhas-reservas").classList.remove("hidden");
      const buscaInput = document.getElementById("busca-telefone");
      if (buscaInput && !buscaInput.value) {
        buscaInput.value = localStorage.getItem("vikings_last_phone") || "";
      }
      carregarMinhasReservas();
    } else if (pagina === "admin") {
      if (!state.isAdmin) {
        mostrarLoginAdmin();
        return;
      }
      calendarioAdminInput.setDate(hoje, false);
      document.getElementById("pagina-admin").classList.remove("hidden");
      carregarHorariosAdmin();
    } else if (pagina === "admin-criar") {
      if (!state.isAdmin) {
        mostrarLoginAdmin();
        return;
      }
      dataCriacaoInput.setDate(hoje, false);
      document.getElementById("pagina-admin-criar").classList.remove("hidden");
      carregarBotoesCriacao();
    }
  }

  // Admin Login
  function mostrarLoginAdmin() {
    if (state.isAdmin) {
      mostrarPagina("admin");
      return;
    }
    document.getElementById("admin-user").value = "";
    document.getElementById("admin-pass").value = "";
    document.getElementById("admin-login-erro").classList.add("hidden");
    abrirModal("admin-login");
    setTimeout(() => document.getElementById("admin-user").focus(), 100);
  }

  function loginAdmin() {
    const user = document.getElementById("admin-user").value.trim();
    const pass = document.getElementById("admin-pass").value;
    const erroEl = document.getElementById("admin-login-erro");

    if (user === "admin" && pass === "admin") {
      state.isAdmin = true;
      sessionStorage.setItem("vikings_admin", "1");
      erroEl.classList.add("hidden");
      fecharModal();
      mostrarPagina("admin");
    } else {
      erroEl.textContent = "Usuário ou senha incorretos.";
      erroEl.classList.remove("hidden");
    }
  }

  function sairAdmin() {
    state.isAdmin = false;
    sessionStorage.removeItem("vikings_admin");
    mostrarPagina("inicial");
  }

  // Cliente: Horários Disponíveis
  async function carregarHorariosDisponiveis() {
    if (!state.selectedDate) return;

    const sub = document.getElementById("subtitulo-horarios");
    sub.textContent = `${formatWeekday(state.selectedDate)}, ${formatDisplayDate(state.selectedDate)}`;

    const container = document.getElementById("horarios");
    container.innerHTML = '<div class="empty-state">Carregando horários...</div>';

    try {
      const snap = await db.collection("horarios").doc(state.selectedDate).get();

      if (!snap.exists) {
        container.innerHTML = '<div class="empty-state">Nenhum horário disponível para esta data.</div>';
        return;
      }

      const data = snap.data() || {};
      const times = sortTimes(Object.keys(data));
      container.innerHTML = "";

      let rendered = 0;
      times.forEach((time) => {
        const slot = data[time];
        if (!slot || typeof slot !== "object") return;
        if (!slot.reservado && isPastSlot(state.selectedDate, time)) return;

        rendered++;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "horario-btn";

        const timeSpan = document.createElement("span");
        timeSpan.textContent = formatTimeDisplay(time);
        const subSpan = document.createElement("span");
        subSpan.className = "horario-sub";

        if (slot.reservado) {
          btn.classList.add("horario-reservado");
          subSpan.textContent = "Reservado";
          btn.onclick = () =>
            mostrarMensagem("Horário ocupado", `O horário de ${formatTimeDisplay(time)} já foi reservado.`);
        } else {
          btn.classList.add("horario-disponivel");
          subSpan.textContent = "Disponível";
          btn.onclick = () => abrirModalReserva(time, false);
        }

        btn.append(timeSpan, subSpan);
        container.appendChild(btn);
      });

      if (rendered === 0) {
        container.innerHTML = '<div class="empty-state">Nenhum horário disponível para esta data.</div>';
      }
    } catch (error) {
      console.error("Erro ao carregar horários:", error);
      container.innerHTML = '<div class="empty-state">Não foi possível carregar os horários. Verifique sua conexão.</div>';
    }
  }

  function abrirModalReserva(time, emModoAdmin = false) {
    state.selectedTime = time;
    state.reservaEmModoAdmin = emModoAdmin;

    document.getElementById("reserva-modal-titulo").textContent = emModoAdmin
      ? "Reserva manual (encaixe)"
      : "Reservar horário";
    document.getElementById("reserva-modal-subtitulo").textContent = `${formatWeekday(
      state.selectedDate
    )}, ${formatDisplayDate(state.selectedDate)} às ${formatTimeDisplay(time)}`;

    const nomeInput = document.getElementById("cliente-nome");
    const telInput = document.getElementById("cliente-telefone");
    const pagInput = document.getElementById("forma-pagamento");

    if (emModoAdmin) {
      nomeInput.value = "";
      telInput.value = "";
      pagInput.value = "PIX";
    } else {
      nomeInput.value = localStorage.getItem("vikings_last_name") || "";
      telInput.value = localStorage.getItem("vikings_last_phone") || "";
      pagInput.value = "";
    }

    document.getElementById("reserva-erro").classList.add("hidden");
    abrirModal("reserva-modal");
  }

  async function confirmarReserva() {
    if (state.busy) return;

    const nome = document.getElementById("cliente-nome").value.trim();
    const telefone = document.getElementById("cliente-telefone").value.trim();
    const pagamento = document.getElementById("forma-pagamento").value;
    const erroEl = document.getElementById("reserva-erro");
    const btn = document.getElementById("btn-confirmar-reserva");

    if (nome.length < 2) {
      erroEl.textContent = "Informe seu nome.";
      erroEl.classList.remove("hidden");
      return;
    }

    const phoneDigits = sanitizePhone(telefone);
    if (phoneDigits.length < 10) {
      erroEl.textContent = "Informe um telefone válido com DDD.";
      erroEl.classList.remove("hidden");
      return;
    }

    if (!pagamento) {
      erroEl.textContent = "Selecione a forma de pagamento.";
      erroEl.classList.remove("hidden");
      return;
    }

    erroEl.classList.add("hidden");
    state.busy = true;
    btn.disabled = true;
    btn.textContent = "Confirmando...";

    const docRef = db.collection("horarios").doc(state.selectedDate);
    const timeKey = state.selectedTime;

    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.get(docRef);
        if (!doc.exists) {
          throw new Error("SLOT_NOT_FOUND");
        }
        const data = doc.data();
        if (!data[timeKey]) {
          throw new Error("SLOT_NOT_FOUND");
        }
        if (data[timeKey].reservado) {
          throw new Error("SLOT_TAKEN");
        }

        transaction.update(docRef, {
          [timeKey]: {
            reservado: true,
            clienteId: state.reservaEmModoAdmin ? "admin_manual" : state.currentUser,
            nome,
            telefone: formatPhoneInput(phoneDigits),
            pagamento,
            dataReserva: new Date().toISOString(),
          },
        });
      });

      if (!state.reservaEmModoAdmin) {
        localStorage.setItem("vikings_last_name", nome);
        localStorage.setItem("vikings_last_phone", formatPhoneInput(phoneDigits));
        saveBookingLocal(state.selectedDate, timeKey);
      }

      if (state.reservaEmModoAdmin) {
        fecharModal();
        carregarHorariosAdmin();
        mostrarMensagem("Encaixe confirmado", `Horário de ${formatTimeDisplay(timeKey)} reservado para ${nome}.`);
      } else {
        carregarHorariosDisponiveis();
        const dataFmt = formatDisplayDate(state.selectedDate);
        const diaSemana = formatWeekday(state.selectedDate);
        const horaFmt = formatTimeDisplay(timeKey);
        const msgZap =
          `Olá! Acabei de agendar um horário na *Barbearia Vikings*:\n\n` +
          `📅 *Data:* ${dataFmt} (${diaSemana})\n` +
          `⏰ *Horário:* ${horaFmt}\n` +
          `👤 *Cliente:* ${nome}\n` +
          `📱 *Telefone:* ${formatPhoneInput(phoneDigits)}\n` +
          `💳 *Pagamento:* ${pagamento}`;

        mostrarModalWhatsApp({
          titulo: "Reserva confirmada",
          mensagem: "Seu horário está garantido. Envie a confirmação no WhatsApp do barbeiro:",
          resumoLinhas: [
            ["Data", `${dataFmt} (${diaSemana})`],
            ["Horário", horaFmt],
            ["Pagamento", pagamento],
          ],
          textoBotao: "Confirmar no WhatsApp",
          url: buildWhatsAppUrl(BARBER_WHATSAPP, msgZap),
        });
      }
    } catch (error) {
      if (error.message === "SLOT_TAKEN") {
        fecharModal();
        mostrarMensagem("Horário ocupado", "Alguém acabou de reservar este horário. Escolha outro.");
        state.reservaEmModoAdmin ? carregarHorariosAdmin() : carregarHorariosDisponiveis();
      } else if (error.message === "SLOT_NOT_FOUND") {
        fecharModal();
        mostrarMensagem("Horário indisponível", "Este horário não está mais disponível.");
        state.reservaEmModoAdmin ? carregarHorariosAdmin() : carregarHorariosDisponiveis();
      } else {
        console.error("Erro ao confirmar reserva:", error);
        erroEl.textContent = "Erro ao confirmar reserva. Tente novamente.";
        erroEl.classList.remove("hidden");
      }
    } finally {
      state.busy = false;
      btn.disabled = false;
      btn.textContent = "Confirmar reserva";
    }
  }

  // Cliente: Minhas Reservas (por aparelho ou busca por telefone)
  function buscarReservasPorTelefone() {
    const input = document.getElementById("busca-telefone");
    const digits = normalizePhone(input ? input.value : "");
    if (digits.length > 0 && digits.length < 10) {
      mostrarMensagem("Telefone inválido", "Digite o número com DDD (ex: 27 99756-3197).");
      return;
    }
    if (digits.length >= 10) {
      localStorage.setItem("vikings_last_phone", formatPhoneInput(digits));
    }
    carregarMinhasReservas(digits);
  }

  async function carregarMinhasReservas(telefoneFiltro = null) {
    const lista = document.getElementById("lista-reservas");
    lista.innerHTML = '<div class="empty-state">Carregando reservas...</div>';

    const inputEl = document.getElementById("busca-telefone");
    const phoneDigits =
      telefoneFiltro !== null ? telefoneFiltro : normalizePhone(inputEl ? inputEl.value : "");

    try {
      const todayStr = formatFirestoreDate(new Date());
      const snapshot = await db
        .collection("horarios")
        .where(firebase.firestore.FieldPath.documentId(), ">=", todayStr)
        .get();

      const minhas = [];
      snapshot.forEach((doc) => {
        const data = doc.data() || {};
        Object.keys(data).forEach((time) => {
          const slot = data[time];
          if (!slot || !slot.reservado) return;

          const matchUser = slot.clienteId === state.currentUser;
          const matchPhone =
            phoneDigits.length >= 10 && normalizePhone(slot.telefone) === phoneDigits;

          if (phoneDigits.length >= 10 ? matchPhone : matchUser) {
            minhas.push({ date: doc.id, time, ...slot });
          }
        });
      });

      minhas.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

      if (minhas.length === 0) {
        lista.innerHTML =
          phoneDigits.length >= 10
            ? `<div class="empty-state">Nenhuma reserva encontrada para ${formatPhoneInput(phoneDigits)}.</div>`
            : '<div class="empty-state">Nenhuma reserva neste aparelho. Digite seu telefone acima para buscar.</div>';
        return;
      }

      lista.innerHTML = "";
      minhas.forEach((item) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "reserva-card";
        card.onclick = () => {
          mostrarConfirmacao(
            "Cancelar reserva",
            `Deseja cancelar o horário de ${formatDisplayDate(item.date)} às ${formatTimeDisplay(item.time)}?`,
            "Sim, cancelar",
            () => cancelarReserva(item, phoneDigits)
          );
        };

        const main = document.createElement("div");
        main.className = "reserva-card-main";

        const dateEl = document.createElement("span");
        dateEl.className = "reserva-card-date";
        dateEl.textContent = `${formatDisplayDate(item.date)} • ${formatTimeDisplay(item.time)}`;

        const metaEl = document.createElement("span");
        metaEl.className = "reserva-card-meta";
        metaEl.textContent = `${formatWeekday(item.date)} • ${item.pagamento || "—"}`;

        const actionEl = document.createElement("span");
        actionEl.className = "reserva-card-action";
        actionEl.textContent = "Cancelar";

        main.append(dateEl, metaEl);
        card.append(main, actionEl);
        lista.appendChild(card);
      });
    } catch (error) {
      console.error("Erro ao carregar reservas:", error);
      lista.innerHTML = '<div class="empty-state">Erro ao carregar suas reservas. Tente novamente.</div>';
    }
  }

  async function cancelarReserva(item, phoneDigits = "") {
    try {
      const docRef = db.collection("horarios").doc(item.date);
      const doc = await docRef.get();
      const slot = doc.exists ? doc.data()[item.time] : null;
      const isOwner =
        slot &&
        slot.reservado &&
        (slot.clienteId === state.currentUser ||
          (phoneDigits.length >= 10 && normalizePhone(slot.telefone) === phoneDigits));

      if (!isOwner) {
        mostrarMensagem("Reserva não encontrada", "Esta reserva já foi cancelada ou removida.");
        carregarMinhasReservas();
        return;
      }

      await docRef.update({
        [item.time]: {
          reservado: false,
          clienteId: null,
          nome: null,
          telefone: null,
          pagamento: null,
        },
      });

      removeBookingLocal(item.date, item.time);
      carregarMinhasReservas();

      const dataFmt = formatDisplayDate(item.date);
      const diaSemana = formatWeekday(item.date);
      const horaFmt = formatTimeDisplay(item.time);
      const msgCancel =
        `Olá! Precisei cancelar minha reserva na *Barbearia Vikings*:\n\n` +
        `📅 *Data:* ${dataFmt} (${diaSemana})\n` +
        `⏰ *Horário:* ${horaFmt}\n` +
        `👤 *Cliente:* ${item.nome || "Cliente"}`;

      mostrarModalWhatsApp({
        titulo: "Reserva cancelada",
        mensagem: "Sua reserva foi cancelada com sucesso. Que tal avisar o barbeiro no WhatsApp?",
        resumoLinhas: [
          ["Data", `${dataFmt} (${diaSemana})`],
          ["Horário", horaFmt],
        ],
        textoBotao: "Comunicar o barbeiro",
        url: buildWhatsAppUrl(BARBER_WHATSAPP, msgCancel),
      });
    } catch (error) {
      console.error("Erro ao cancelar reserva:", error);
      mostrarMensagem("Erro", "Não foi possível cancelar a reserva. Tente novamente.");
    }
  }

  // Admin: Visualizar Horários do Dia
  async function carregarHorariosAdmin() {
    if (!state.selectedDate) return;

    const container = document.getElementById("horarios-admin");
    const resumo = document.getElementById("admin-resumo");
    container.innerHTML = '<div class="empty-state">Carregando...</div>';
    resumo.classList.add("hidden");

    try {
      const snap = await db.collection("horarios").doc(state.selectedDate).get();

      if (!snap.exists) {
        container.innerHTML = '<div class="empty-state">Nenhum horário cadastrado para esta data.</div>';
        return;
      }

      const data = snap.data() || {};
      const times = sortTimes(Object.keys(data));
      if (times.length === 0) {
        container.innerHTML = '<div class="empty-state">Nenhum horário cadastrado para esta data.</div>';
        return;
      }

      let livres = 0;
      let reservados = 0;
      container.innerHTML = "";

      times.forEach((time) => {
        const slot = data[time];
        if (!slot || typeof slot !== "object") return;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "horario-btn";

        const timeSpan = document.createElement("span");
        timeSpan.textContent = formatTimeDisplay(time);
        const subSpan = document.createElement("span");
        subSpan.className = "horario-sub";

        if (slot.reservado) {
          reservados++;
          btn.classList.add("horario-reservado");
          subSpan.textContent = slot.nome ? slot.nome.split(" ")[0] : "Reservado";
          btn.onclick = () => mostrarInfoReservaAdmin(slot, time);
        } else {
          livres++;
          btn.classList.add("horario-disponivel");
          subSpan.textContent = "Disponível";
          btn.onclick = () => abrirModalSlotAdmin(time);
        }

        btn.append(timeSpan, subSpan);
        container.appendChild(btn);
      });

      document.getElementById("stat-livres").textContent = String(livres);
      document.getElementById("stat-reservados").textContent = String(reservados);
      resumo.classList.remove("hidden");
    } catch (error) {
      console.error("Erro ao carregar horários admin:", error);
      container.innerHTML = '<div class="empty-state">Erro ao carregar horários.</div>';
    }
  }

  function mostrarInfoReservaAdmin(reserva, time) {
    state.reservaAtual = reserva;
    state.selectedTime = time;

    document.getElementById("info-data").textContent = formatDisplayDate(state.selectedDate);
    document.getElementById("info-horario").textContent = formatTimeDisplay(time);
    document.getElementById("info-nome").textContent = reserva.nome || "—";
    document.getElementById("info-telefone").textContent = reserva.telefone || "—";
    document.getElementById("info-pagamento").textContent = reserva.pagamento || "—";

    const zapLink = document.getElementById("info-whatsapp-cliente");
    const phoneDigits = sanitizePhone(reserva.telefone);
    if (phoneDigits.length >= 10) {
      const msg = `Olá ${reserva.nome || ""}, tudo bem? Falando sobre seu horário na Barbearia Vikings em ${formatDisplayDate(
        state.selectedDate
      )} às ${formatTimeDisplay(time)}.`;
      zapLink.href = buildWhatsAppUrl(phoneDigits, msg);
      zapLink.classList.remove("hidden");
    } else {
      zapLink.classList.add("hidden");
    }

    abrirModal("info-reserva-modal");
  }

  function abrirModalSlotAdmin(time) {
    state.selectedTime = time;
    document.getElementById("admin-slot-subtitulo").textContent = `${formatDisplayDate(
      state.selectedDate
    )} às ${formatTimeDisplay(time)}`;
    abrirModal("admin-slot-modal");
  }

  function abrirReservaManualAdmin() {
    abrirModalReserva(state.selectedTime, true);
  }

  function pedirConfirmacaoLiberarAdmin() {
    const time = state.selectedTime;
    mostrarConfirmacao(
      "Liberar horário",
      `Deseja cancelar a reserva de ${state.reservaAtual?.nome || "cliente"} às ${formatTimeDisplay(
        time
      )} e deixar o horário livre novamente?`,
      "Liberar horário",
      () => cancelarReservaAdmin()
    );
  }

  function pedirConfirmacaoRemoverAdmin() {
    const time = state.selectedTime;
    mostrarConfirmacao(
      "Excluir horário",
      `Deseja remover completamente o horário ${formatTimeDisplay(time)} de ${formatDisplayDate(
        state.selectedDate
      )}?`,
      "Excluir horário",
      () => removerHorarioAdmin()
    );
  }

  async function cancelarReservaAdmin() {
    try {
      await db
        .collection("horarios")
        .doc(state.selectedDate)
        .update({
          [state.selectedTime]: {
            reservado: false,
            clienteId: null,
            nome: null,
            telefone: null,
            pagamento: null,
          },
        });
      carregarHorariosAdmin();
      mostrarMensagem("Horário liberado", `O horário ${formatTimeDisplay(state.selectedTime)} está disponível novamente.`);
    } catch (error) {
      console.error("Erro ao liberar horário:", error);
      mostrarMensagem("Erro", "Não foi possível liberar o horário.");
    }
  }

  async function removerHorarioAdmin() {
    try {
      await db
        .collection("horarios")
        .doc(state.selectedDate)
        .update({
          [state.selectedTime]: firebase.firestore.FieldValue.delete(),
        });
      carregarHorariosAdmin();
      mostrarMensagem("Horário excluído", `O horário ${formatTimeDisplay(state.selectedTime)} foi removido.`);
    } catch (error) {
      console.error("Erro ao remover horário:", error);
      mostrarMensagem("Erro", "Não foi possível remover o horário.");
    }
  }

  // Admin: Criar / Editar Horários
  async function carregarBotoesCriacao() {
    if (!state.selectedDate) return;

    const container = document.getElementById("botoes-horarios");
    container.innerHTML = '<div class="empty-state">Carregando...</div>';

    try {
      const snap = await db.collection("horarios").doc(state.selectedDate).get();
      state.horariosExistentesCriacao = snap.exists ? snap.data() || {} : {};
    } catch {
      state.horariosExistentesCriacao = {};
    }

    renderBotoesCriacao();
  }

  function renderBotoesCriacao() {
    const container = document.getElementById("botoes-horarios");
    container.innerHTML = "";

    const existingKeys = Object.keys(state.horariosExistentesCriacao);
    const allTimes = sortTimes([...DEFAULT_SLOTS, ...state.customSlots, ...existingKeys]);

    allTimes.forEach((time) => {
      const existing = state.horariosExistentesCriacao[time];
      const isSelected = Boolean(existing);
      const isReserved = Boolean(existing && existing.reservado);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "horario-btn";
      btn.dataset.time = time;
      btn.dataset.selected = isSelected ? "true" : "false";
      btn.dataset.reserved = isReserved ? "true" : "false";

      const timeSpan = document.createElement("span");
      timeSpan.textContent = formatTimeDisplay(time);
      const subSpan = document.createElement("span");
      subSpan.className = "horario-sub";

      if (isReserved) {
        btn.classList.add("horario-reservado");
        subSpan.textContent = "Reservado";
        btn.onclick = () =>
          mostrarMensagem("Horário reservado", "Este horário já tem uma reserva. Gerencie-o na tela do dia.");
      } else if (isSelected) {
        btn.classList.add("horario-disponivel");
        subSpan.textContent = "Ativo";
        btn.onclick = () => toggleHorarioSelecionado(btn);
      } else {
        btn.classList.add("horario-inativo");
        subSpan.textContent = "Inativo";
        btn.onclick = () => toggleHorarioSelecionado(btn);
      }

      btn.append(timeSpan, subSpan);
      container.appendChild(btn);
    });
  }

  function toggleHorarioSelecionado(btn) {
    if (btn.dataset.reserved === "true") return;
    const isNowSelected = btn.dataset.selected !== "true";
    btn.dataset.selected = isNowSelected ? "true" : "false";
    btn.classList.toggle("horario-disponivel", isNowSelected);
    btn.classList.toggle("horario-inativo", !isNowSelected);
    const sub = btn.querySelector(".horario-sub");
    if (sub) sub.textContent = isNowSelected ? "Ativo" : "Inativo";
  }

  function marcarTodosHorarios() {
    document.querySelectorAll("#botoes-horarios .horario-btn").forEach((btn) => {
      if (btn.dataset.reserved === "true") return;
      btn.dataset.selected = "true";
      btn.classList.add("horario-disponivel");
      btn.classList.remove("horario-inativo");
      const sub = btn.querySelector(".horario-sub");
      if (sub) sub.textContent = "Ativo";
    });
  }

  function desmarcarTodosHorarios() {
    document.querySelectorAll("#botoes-horarios .horario-btn").forEach((btn) => {
      if (btn.dataset.reserved === "true") return;
      btn.dataset.selected = "false";
      btn.classList.remove("horario-disponivel");
      btn.classList.add("horario-inativo");
      const sub = btn.querySelector(".horario-sub");
      if (sub) sub.textContent = "Inativo";
    });
  }

  function abrirModalHorarioPersonalizado() {
    document.getElementById("custom-time-input").value = "";
    document.getElementById("custom-time-erro").classList.add("hidden");
    abrirModal("custom-time-modal");
  }

  function confirmarHorarioPersonalizado() {
    const val = document.getElementById("custom-time-input").value;
    const erroEl = document.getElementById("custom-time-erro");
    if (!val || !/^\d{2}:\d{2}$/.test(val)) {
      erroEl.textContent = "Informe um horário válido.";
      erroEl.classList.remove("hidden");
      return;
    }

    if (!state.customSlots.includes(val)) {
      state.customSlots.push(val);
    }
    if (!state.horariosExistentesCriacao[val]) {
      state.horariosExistentesCriacao[val] = {
        reservado: false,
        clienteId: null,
        nome: null,
        telefone: null,
        pagamento: null,
      };
    }

    fecharModal();
    renderBotoesCriacao();
  }

  async function salvarHorarios() {
    if (!state.selectedDate) return;

    const payload = {};
    let selectedCount = 0;

    document.querySelectorAll("#botoes-horarios .horario-btn").forEach((btn) => {
      const time = btn.dataset.time;
      const isSelected = btn.dataset.selected === "true";
      const existing = state.horariosExistentesCriacao[time];

      if (isSelected) {
        selectedCount++;
        payload[time] =
          existing && existing.reservado
            ? existing
            : {
                reservado: false,
                clienteId: null,
                nome: null,
                telefone: null,
                pagamento: null,
              };
      }
    });

    if (selectedCount === 0) {
      mostrarMensagem("Nenhum horário selecionado", "Selecione pelo menos um horário para salvar.");
      return;
    }

    try {
      await db.collection("horarios").doc(state.selectedDate).set(payload);
      state.horariosExistentesCriacao = payload;
      mostrarMensagem(
        "Horários salvos",
        `${selectedCount} horário(s) salvo(s) para ${formatDisplayDate(state.selectedDate)}.`
      );
      renderBotoesCriacao();
    } catch (error) {
      console.error("Erro ao salvar horários:", error);
      mostrarMensagem("Erro", "Não foi possível salvar os horários.");
    }
  }

  function preencherSemana() {
    if (!state.selectedDate) return;

    const selectedTimes = [];
    document.querySelectorAll('#botoes-horarios .horario-btn[data-selected="true"]').forEach((btn) => {
      selectedTimes.push(btn.dataset.time);
    });

    if (selectedTimes.length === 0) {
      mostrarMensagem("Nenhum horário selecionado", "Marque os horários desejados antes de replicar para a semana.");
      return;
    }

    mostrarConfirmacao(
      "Replicar próximos 6 dias",
      `Deseja aplicar os ${selectedTimes.length} horários selecionados nos próximos 6 dias (mantendo reservas já existentes)?`,
      "Replicar semana",
      async () => {
        try {
          for (let i = 1; i <= 6; i++) {
            const targetDate = addDays(state.selectedDate, i);
            const docRef = db.collection("horarios").doc(targetDate);
            const snap = await docRef.get();
            const existing = snap.exists ? snap.data() || {} : {};
            const merged = { ...existing };

            selectedTimes.forEach((time) => {
              if (!merged[time]) {
                merged[time] = {
                  reservado: false,
                  clienteId: null,
                  nome: null,
                  telefone: null,
                  pagamento: null,
                };
              }
            });

            await docRef.set(merged, { merge: true });
          }
          mostrarMensagem("Semana preenchida", "Os horários foram replicados para os próximos 6 dias.");
        } catch (error) {
          console.error("Erro ao preencher semana:", error);
          mostrarMensagem("Erro", "Não foi possível replicar os horários.");
        }
      },
      false
    );
  }

  function limparDia() {
    if (!state.selectedDate) return;
    mostrarConfirmacao(
      "Limpar todos do dia",
      `Deseja remover TODOS os horários de ${formatDisplayDate(state.selectedDate)} (incluindo reservas)?`,
      "Limpar dia",
      async () => {
        try {
          await db.collection("horarios").doc(state.selectedDate).delete();
          state.horariosExistentesCriacao = {};
          renderBotoesCriacao();
          mostrarMensagem("Dia limpo", "Todos os horários desta data foram removidos.");
        } catch (error) {
          console.error("Erro ao limpar dia:", error);
          mostrarMensagem("Erro", "Não foi possível limpar os horários.");
        }
      }
    );
  }

  // Inicialização
  document.addEventListener("DOMContentLoaded", () => {
    state.currentUser = localStorage.getItem("agendamento_user") || generateUserId();
    localStorage.setItem("agendamento_user", state.currentUser);
    state.selectedDate = formatFirestoreDate(new Date());

    const telInput = document.getElementById("cliente-telefone");
    if (telInput) {
      telInput.addEventListener("input", (e) => {
        e.target.value = formatPhoneInput(e.target.value);
      });
    }

    const buscaTelInput = document.getElementById("busca-telefone");
    if (buscaTelInput) {
      buscaTelInput.addEventListener("input", (e) => {
        e.target.value = formatPhoneInput(e.target.value);
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") fecharModal();
    });

    const baseFlatpickr = {
      locale: "pt",
      minDate: "today",
      dateFormat: "d/m/Y",
      defaultDate: new Date(),
      disableMobile: true,
    };

    calendarioInput = flatpickr("#calendario-input", {
      ...baseFlatpickr,
      onChange: (dates) => {
        if (!dates[0]) return;
        state.selectedDate = formatFirestoreDate(dates[0]);
        atualizarBotoesProximoDia();
        carregarHorariosDisponiveis();
      },
    });

    calendarioAdminInput = flatpickr("#calendario-admin-input", {
      ...baseFlatpickr,
      minDate: null,
      onChange: (dates) => {
        if (!dates[0]) return;
        state.selectedDate = formatFirestoreDate(dates[0]);
        atualizarBotoesProximoDia();
        carregarHorariosAdmin();
      },
    });

    dataCriacaoInput = flatpickr("#data-criacao-input", {
      ...baseFlatpickr,
      onChange: (dates) => {
        if (!dates[0]) return;
        state.selectedDate = formatFirestoreDate(dates[0]);
        atualizarBotoesProximoDia();
        carregarBotoesCriacao();
      },
    });

    atualizarBotoesProximoDia();

    if (window.location.hash === "#horarios") {
      mostrarPagina("horarios");
    }
  });

  // Expõe funções usadas pelos handlers inline
  window.mostrarPagina = mostrarPagina;
  window.mostrarLoginAdmin = mostrarLoginAdmin;
  window.loginAdmin = loginAdmin;
  window.sairAdmin = sairAdmin;
  window.fecharModal = fecharModal;
  window.confirmarAcao = confirmarAcao;
  window.confirmarReserva = confirmarReserva;
  window.buscarReservasPorTelefone = buscarReservasPorTelefone;
  window.avancarUmDia = avancarUmDia;
  window.abrirReservaManualAdmin = abrirReservaManualAdmin;
  window.pedirConfirmacaoLiberarAdmin = pedirConfirmacaoLiberarAdmin;
  window.pedirConfirmacaoRemoverAdmin = pedirConfirmacaoRemoverAdmin;
  window.marcarTodosHorarios = marcarTodosHorarios;
  window.desmarcarTodosHorarios = desmarcarTodosHorarios;
  window.abrirModalHorarioPersonalizado = abrirModalHorarioPersonalizado;
  window.confirmarHorarioPersonalizado = confirmarHorarioPersonalizado;
  window.salvarHorarios = salvarHorarios;
  window.preencherSemana = preencherSemana;
  window.limparDia = limparDia;
})();

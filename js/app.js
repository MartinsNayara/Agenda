/*
 * AGENDA ONLINE — front-end (roda no GitHub Pages, sem servidor)
 * Lê os horários ocupados da planilha (via Apps Script), calcula os
 * horários livres no navegador e envia a reserva de volta para a planilha.
 */
(function () {
  'use strict';

  const API_URL = ((window.AGENDA_CONFIG || {}).API_URL || '').trim();
  const DEMO = !API_URL;

  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const SEMANA_LONGA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  const $ = (id) => document.getElementById(id);
  const el = {
    banner: $('demo-banner'), empresa: $('empresa'), logo: $('logo'), rodape: $('rodape-empresa'),
    passos: $('passos'), agenda: $('agenda'), carregando: $('carregando'), grade: $('grade'),
    mesTitulo: $('mes-titulo'), mesAnt: $('mes-ant'), mesProx: $('mes-prox'),
    semana: $('cal-semana'), dias: $('cal-dias'),
    diaTitulo: $('dia-titulo'), diaSub: $('dia-sub'), lista: $('lista-horarios'),
    formCard: $('form-card'), form: $('form'), resumo: $('resumo'), erro: $('erro'),
    confirmar: $('confirmar'), voltar: $('voltar'), telefone: $('telefone'), nome: $('nome'),
    campoServico: $('campo-servico'), servico: $('servico'),
    sucesso: $('sucesso'), sucessoTexto: $('sucesso-texto'), sucessoId: $('sucesso-id'),
    linkAgenda: $('link-agenda'), linkWhats: $('link-whats'), novo: $('novo'),
  };

  const st = {
    cfg: null, ocupados: {}, bloqueios: {},
    agoraBase: 0, carregadoEm: 0, hoje: '', limite: '',
    mes: '', data: '', hora: '',
  };

  /* ---------------- datas (tudo em "aaaa-mm-dd" e "HH:MM") ---------------- */
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
  const hmStr = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  const isoUTC = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const somaDias = (iso, n) => new Date(isoUTC(iso) + n * 864e5).toISOString().slice(0, 10);
  const diaSemana = (iso) => new Date(isoUTC(iso)).getUTCDay();
  const absMin = (iso, h) => isoUTC(iso) / 6e4 + hm(h);
  const agoraMin = () => st.agoraBase + (Date.now() - st.carregadoEm) / 6e4;
  const dataLonga = (iso) => {
    const [, m, d] = iso.split('-').map(Number);
    const t = `${SEMANA_LONGA[diaSemana(iso)]}, ${d} de ${MESES[m - 1]}`;
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- regra de horários (igual ao Codigo.gs) ---------------- */
  function gerarHorarios(cfg) {
    const out = [];
    const fim = hm(cfg.fechamento), d = cfg.duracao;
    const temPausa = cfg.pausaInicio && cfg.pausaFim;
    const pi = temPausa ? hm(cfg.pausaInicio) : 0, pf = temPausa ? hm(cfg.pausaFim) : 0;
    let t = hm(cfg.abertura);
    while (t + d <= fim) {
      if (temPausa && t < pf && t + d > pi) { t = pf; continue; }
      out.push(hmStr(t));
      t += d;
    }
    return out;
  }

  function horariosLivres(iso) {
    const c = st.cfg;
    if (!c || iso < st.hoje || iso > st.limite) return [];
    if (!c.dias.includes(DIAS[diaSemana(iso)])) return [];
    const bl = st.bloqueios[iso] || [];
    if (bl.some((b) => !b.ini)) return [];
    const ocup = st.ocupados[iso] || [];
    const minimo = agoraMin() + c.antecedenciaHoras * 60;
    return gerarHorarios(c).filter((h) => {
      const a = hm(h), b = a + c.duracao;
      if (absMin(iso, h) < minimo) return false;
      if (bl.some((x) => a < hm(x.fim) && b > hm(x.ini))) return false;
      return ocup.filter((o) => a < hm(o) + c.duracao && b > hm(o)).length < c.vagas;
    });
  }

  function diaDeAtendimento(iso) {
    return iso >= st.hoje && iso <= st.limite && st.cfg.dias.includes(DIAS[diaSemana(iso)]);
  }

  function primeiroDiaLivre() {
    for (let d = st.hoje; d <= st.limite; d = somaDias(d, 1)) if (horariosLivres(d).length) return d;
    return '';
  }

  /* ---------------- comunicação com a planilha ---------------- */
  async function buscarAgenda() {
    if (DEMO) return demo.agenda();
    const r = await fetch(API_URL + (API_URL.includes('?') ? '&' : '?') + 't=' + Date.now());
    return r.json();
  }

  async function enviarReserva(dados) {
    if (DEMO) return demo.reservar(dados);
    // Sem cabeçalhos extras = requisição "simples" (evita bloqueio de CORS no Apps Script)
    const r = await fetch(API_URL, { method: 'POST', body: JSON.stringify(dados) });
    return r.json();
  }

  /* ---------------- carregamento ---------------- */
  async function carregar(manterDia) {
    el.carregando.hidden = false;
    el.grade.hidden = true;
    el.carregando.innerHTML = '<span class="spinner" aria-hidden="true"></span><span>Carregando agenda…</span>';
    try {
      const r = await buscarAgenda();
      if (!r || !r.ok) throw new Error((r && r.erro) || 'Resposta inválida da planilha.');
      aplicar(r, manterDia);
      el.carregando.hidden = true;
      el.grade.hidden = false;
    } catch (e) {
      console.error(e);
      el.carregando.innerHTML = `<span>Não foi possível carregar a agenda. ${esc(e.message || '')}</span>
        <button type="button" class="btn sec" id="tentar">Tentar de novo</button>`;
      $('tentar').onclick = () => carregar(manterDia);
    }
  }

  function aplicar(r, manterDia) {
    st.cfg = r.config;
    st.ocupados = r.ocupados || {};
    st.bloqueios = r.bloqueios || {};
    st.carregadoEm = Date.now();
    st.hoje = r.agora.slice(0, 10);
    st.agoraBase = absMin(st.hoje, r.agora.slice(11, 16));
    st.limite = somaDias(st.hoje, st.cfg.diasAFrente);

    aplicarMarca();

    if (!manterDia || !st.data || !horariosLivres(st.data).length) {
      st.data = primeiroDiaLivre();
    }
    if (st.hora && !horariosLivres(st.data).includes(st.hora)) st.hora = '';
    st.mes = (st.data || st.hoje).slice(0, 7);
    renderCalendario();
    renderHorarios();
    marcarPasso(st.hora ? 3 : st.data ? 2 : 1);
  }

  function aplicarMarca() {
    const c = st.cfg;
    document.title = `Agendar horário · ${c.empresa}`;
    el.empresa.textContent = c.empresa;
    el.rodape.textContent = c.empresa;
    el.logo.textContent = c.empresa.trim().charAt(0).toUpperCase() || 'A';
    if (c.cor) {
      document.documentElement.style.setProperty('--cor', c.cor);
      document.documentElement.style.setProperty('--cor-suave', c.cor + '17');
    }
    if (c.servicos && c.servicos.length) {
      el.servico.innerHTML = c.servicos.map((s) => `<option>${esc(s)}</option>`).join('');
      el.campoServico.hidden = false;
    } else {
      el.campoServico.hidden = true;
    }
  }

  /* ---------------- calendário ---------------- */
  function renderCalendario() {
    const [y, m] = st.mes.split('-').map(Number);
    el.mesTitulo.textContent = `${MESES[m - 1]} ${y}`;
    const offset = diaSemana(`${y}-${pad(m)}-01`);
    const nDias = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const frag = document.createDocumentFragment();
    for (let i = 0; i < offset; i++) frag.appendChild(document.createElement('span'));
    for (let d = 1; d <= nDias; d++) {
      const iso = `${y}-${pad(m)}-${pad(d)}`;
      const livres = horariosLivres(iso).length;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dia';
      b.textContent = d;
      b.dataset.iso = iso;
      if (livres) {
        b.classList.add('livre');
        b.setAttribute('aria-label', `${dataLonga(iso)}: ${livres} ${livres > 1 ? 'horários livres' : 'horário livre'}`);
      } else {
        b.disabled = true;
        if (diaDeAtendimento(iso)) { b.classList.add('lotado'); b.title = 'Sem horários livres'; }
      }
      if (iso === st.hoje) b.classList.add('hoje');
      if (iso === st.data) { b.classList.add('selecionado'); b.setAttribute('aria-pressed', 'true'); }
      frag.appendChild(b);
    }
    el.dias.replaceChildren(frag);
    el.mesAnt.disabled = st.mes <= st.hoje.slice(0, 7);
    el.mesProx.disabled = st.mes >= st.limite.slice(0, 7);
  }

  function mudarMes(delta) {
    const [y, m] = st.mes.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    st.mes = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
    renderCalendario();
  }

  /* ---------------- horários ---------------- */
  function renderHorarios() {
    if (!st.data) {
      el.diaTitulo.textContent = 'Agenda cheia';
      el.diaSub.textContent = '';
      el.lista.innerHTML = '<p class="vazio-msg">No momento não há horários livres. Volte mais tarde ou fale com a gente.</p>';
      return;
    }
    const livres = horariosLivres(st.data);
    el.diaTitulo.textContent = dataLonga(st.data);
    el.diaSub.textContent = livres.length
      ? `${livres.length} ${livres.length > 1 ? 'horários disponíveis' : 'horário disponível'} · ${st.cfg.duracao} min cada`
      : '';
    if (!livres.length) {
      el.lista.innerHTML = '<p class="vazio-msg">Nenhum horário livre neste dia. Escolha outra data.</p>';
      return;
    }
    const grupos = [['Manhã', (h) => h < '12:00'], ['Tarde', (h) => h >= '12:00' && h < '18:00'], ['Noite', (h) => h >= '18:00']];
    el.lista.innerHTML = grupos.map(([nome, f]) => {
      const hs = livres.filter(f);
      if (!hs.length) return '';
      return `<div class="periodo">${nome}</div><div class="horas">${hs.map((h) =>
        `<button type="button" class="hora${h === st.hora ? ' sel' : ''}" data-hora="${h}" aria-pressed="${h === st.hora}">${h}</button>`
      ).join('')}</div>`;
    }).join('');
  }

  function marcarPasso(n) {
    [...el.passos.children].forEach((li, i) => {
      li.classList.toggle('ativo', i === n - 1);
      li.classList.toggle('feito', i < n - 1);
    });
  }

  /* ---------------- formulário ---------------- */
  function abrirFormulario() {
    el.resumo.innerHTML = `<span class="ico" aria-hidden="true">📅</span>
      <div>${esc(dataLonga(st.data))} às ${esc(st.hora)}
      <small>${st.cfg.duracao} minutos · ${esc(st.cfg.empresa)}</small></div>`;
    el.formCard.hidden = false;
    el.erro.hidden = true;
    marcarPasso(3);
    el.formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => el.nome.focus({ preventScroll: true }), 350);
  }

  function mostrarErro(msg) {
    el.erro.textContent = msg;
    el.erro.hidden = false;
  }

  // Máscara simples de telefone brasileiro
  el.telefone.addEventListener('input', () => {
    const d = el.telefone.value.replace(/\D/g, '').slice(0, 11);
    let v = d;
    if (d.length > 2) v = `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length > 6) v = `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
    el.telefone.value = v;
  });

  el.form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    el.erro.hidden = true;
    const fd = new FormData(el.form);
    const dados = {
      data: st.data, hora: st.hora,
      nome: String(fd.get('nome') || '').trim(),
      telefone: String(fd.get('telefone') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      servico: el.campoServico.hidden ? '' : String(fd.get('servico') || ''),
      obs: String(fd.get('obs') || '').trim(),
      website: String(fd.get('website') || ''),
    };

    el.form.querySelectorAll('.invalido').forEach((x) => x.classList.remove('invalido'));
    if (dados.nome.length < 2) { el.nome.classList.add('invalido'); el.nome.focus(); return mostrarErro('Informe seu nome.'); }
    if (dados.telefone.replace(/\D/g, '').length < 10) { el.telefone.classList.add('invalido'); el.telefone.focus(); return mostrarErro('Informe um WhatsApp/telefone com DDD.'); }
    if (dados.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dados.email)) return mostrarErro('Confira o e-mail digitado.');

    el.confirmar.disabled = true;
    el.confirmar.textContent = 'Confirmando…';
    try {
      const r = await enviarReserva(dados);
      if (r && r.ok) {
        mostrarSucesso(r.id, dados);
      } else {
        mostrarErro((r && r.erro) || 'Não foi possível concluir. Tente novamente.');
        if (r && r.codigo === 'OCUPADO') { st.hora = ''; el.formCard.hidden = true; await carregar(true); el.agenda.scrollIntoView({ behavior: 'smooth' }); }
      }
    } catch (e) {
      console.error(e);
      mostrarErro('Falha de conexão. Verifique sua internet e tente de novo.');
    } finally {
      el.confirmar.disabled = false;
      el.confirmar.textContent = 'Confirmar agendamento';
    }
  });

  function mostrarSucesso(id, d) {
    const c = st.cfg;
    const titulo = (d.servico ? d.servico + ' – ' : 'Atendimento – ') + c.empresa;
    el.sucessoTexto.innerHTML = `<strong>${esc(dataLonga(d.data))} às ${esc(d.hora)}</strong>${d.servico ? ' · ' + esc(d.servico) : ''}<br>Te esperamos, ${esc(d.nome.split(' ')[0])}!`;
    el.sucessoId.textContent = id;

    const ini = d.data.replace(/-/g, '') + 'T' + d.hora.replace(':', '') + '00';
    const fimM = Math.min(hm(d.hora) + c.duracao, 23 * 60 + 59);
    const fim = d.data.replace(/-/g, '') + 'T' + hmStr(fimM).replace(':', '') + '00';
    el.linkAgenda.href = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
      + '&text=' + encodeURIComponent(titulo)
      + '&dates=' + ini + '/' + fim
      + (c.fuso ? '&ctz=' + encodeURIComponent(c.fuso) : '')
      + '&details=' + encodeURIComponent('Código da reserva: ' + id);

    if (c.whatsapp) {
      const msg = `Olá! Acabei de agendar pelo site:\n📅 ${dataLonga(d.data)} às ${d.hora}`
        + (d.servico ? `\n✂️ ${d.servico}` : '') + `\n👤 ${d.nome}\nCódigo: ${id}`;
      el.linkWhats.href = `https://wa.me/${c.whatsapp}?text=${encodeURIComponent(msg)}`;
      el.linkWhats.hidden = false;
    } else {
      el.linkWhats.hidden = true;
    }

    el.agenda.hidden = true;
    el.formCard.hidden = true;
    el.passos.hidden = true;
    el.sucesso.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- eventos ---------------- */
  el.dias.addEventListener('click', (ev) => {
    const b = ev.target.closest('.dia');
    if (!b || b.disabled) return;
    st.data = b.dataset.iso;
    st.hora = '';
    el.formCard.hidden = true;
    renderCalendario();
    renderHorarios();
    marcarPasso(2);
    if (window.matchMedia('(max-width: 760px)').matches) el.diaTitulo.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  el.lista.addEventListener('click', (ev) => {
    const b = ev.target.closest('.hora');
    if (!b) return;
    st.hora = b.dataset.hora;
    renderHorarios();
    abrirFormulario();
  });

  el.mesAnt.addEventListener('click', () => mudarMes(-1));
  el.mesProx.addEventListener('click', () => mudarMes(1));
  el.voltar.addEventListener('click', () => {
    st.hora = '';
    el.formCard.hidden = true;
    renderHorarios();
    marcarPasso(2);
    el.agenda.scrollIntoView({ behavior: 'smooth' });
  });
  el.novo.addEventListener('click', () => {
    el.form.reset();
    st.hora = '';
    el.sucesso.hidden = true;
    el.passos.hidden = false;
    el.agenda.hidden = false;
    carregar(false);
  });

  /* ---------------- modo demonstração ---------------- */
  const demo = {
    chave: 'agenda-demo-reservas',
    cfg: {
      empresa: 'Studio Exemplo', cor: '#0f766e', duracao: 60,
      abertura: '08:00', fechamento: '18:00', pausaInicio: '12:00', pausaFim: '13:00',
      dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'], vagas: 1, antecedenciaHoras: 2, diasAFrente: 30,
      servicos: ['Corte de cabelo', 'Barba', 'Corte + barba', 'Coloração'], whatsapp: '',
      fuso: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    lista() { try { return JSON.parse(localStorage.getItem(this.chave)) || []; } catch (_) { return []; } },
    salvar(l) { try { localStorage.setItem(this.chave, JSON.stringify(l)); } catch (_) { /* sem storage */ } },
    agoraLocal() {
      const d = new Date();
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },
    agenda() {
      const agora = this.agoraLocal();
      const hoje = agora.slice(0, 10);
      const ocupados = {};
      const slots = gerarHorarios(this.cfg);
      // Reservas fictícias para mostrar horários ocupados e um dia lotado
      for (let i = 0; i <= this.cfg.diasAFrente; i++) {
        const iso = somaDias(hoje, i);
        slots.forEach((h, j) => {
          if (i === 3 || (i * 3 + j) % 4 === 0) (ocupados[iso] = ocupados[iso] || []).push(h);
        });
      }
      this.lista().forEach((r) => (ocupados[r.data] = ocupados[r.data] || []).push(r.hora));
      const natal = `${hoje.slice(0, 4)}-12-25`;
      return { ok: true, config: this.cfg, agora, ocupados, bloqueios: { [natal]: [{ ini: '', fim: '' }] } };
    },
    reservar(d) {
      if (!horariosLivres(d.data).includes(d.hora)) {
        return { ok: false, codigo: 'OCUPADO', erro: 'Esse horário acabou de ser ocupado. Por favor, escolha outro.' };
      }
      const id = Math.random().toString(36).slice(2, 8).toUpperCase();
      const l = this.lista();
      l.push({ id, data: d.data, hora: d.hora });
      this.salvar(l);
      return new Promise((ok) => setTimeout(() => ok({ ok: true, id }), 500));
    },
  };

  /* ---------------- início ---------------- */
  el.semana.innerHTML = SEMANA.map((d) => `<span>${d}</span>`).join('');
  el.banner.hidden = !DEMO;
  carregar(false);
})();

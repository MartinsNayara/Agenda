/**
 * AGENDA ONLINE — backend em Google Apps Script
 * ------------------------------------------------------------
 * A planilha é o "banco de dados". Este script:
 *  - cria as abas Reservas, Config e Bloqueios (menu 📅 Agenda › Configurar planilha);
 *  - adiciona o menu 📅 Agenda › Nova reserva (calendário com horários livres dentro da planilha);
 *  - publica uma API (App da Web) que o site no GitHub Pages usa para
 *    ler os horários livres (GET) e gravar reservas (POST).
 *
 * Por privacidade, a API NUNCA devolve nomes/telefones de clientes —
 * só os horários ocupados.
 */

const ABA_RESERVAS = 'Reservas';
const ABA_CONFIG = 'Config';
const ABA_BLOQUEIOS = 'Bloqueios';

const COLUNAS = ['ID', 'Data', 'Horário', 'Cliente', 'Telefone', 'E-mail', 'Serviço', 'Observações', 'Status', 'Origem', 'Criado em'];
const COL = { id: 0, data: 1, hora: 2, cliente: 3, telefone: 4, email: 5, servico: 6, obs: 7, status: 8, origem: 9, criado: 10 };
const STATUS = ['Confirmado', 'Concluído', 'Faltou', 'Cancelado'];
const STATUS_QUE_LIBERA = ['cancelado']; // reservas com esse status liberam o horário

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

// [rótulo na aba Config, chave interna, valor padrão, dica]
const CONFIG_CAMPOS = [
  ['Nome da empresa', 'empresa', 'Minha Empresa', 'Aparece no topo do site'],
  ['Cor do site', 'cor', '#0f766e', 'Cor principal em hexadecimal (ex.: #0f766e)'],
  ['Duração do atendimento (min)', 'duracao', '60', 'Tamanho de cada horário'],
  ['Abertura', 'abertura', '08:00', 'Formato HH:MM'],
  ['Fechamento', 'fechamento', '18:00', 'O último atendimento termina até este horário'],
  ['Pausa - início', 'pausaInicio', '12:00', 'Deixe vazio se não houver pausa (almoço)'],
  ['Pausa - fim', 'pausaFim', '13:00', ''],
  ['Dias de atendimento', 'dias', 'seg,ter,qua,qui,sex,sab', 'Use: dom,seg,ter,qua,qui,sex,sab'],
  ['Vagas por horário', 'vagas', '1', 'Clientes atendidos ao mesmo tempo (ex.: nº de profissionais)'],
  ['Antecedência mínima (horas)', 'antecedenciaHoras', '2', 'Evita reservas em cima da hora pelo site'],
  ['Dias liberados à frente', 'diasAFrente', '30', 'Até quantos dias no futuro o site mostra'],
  ['Serviços', 'servicos', 'Consulta, Retorno, Avaliação', 'Separe por vírgula (vazio = não pergunta)'],
  ['WhatsApp da empresa', 'whatsapp', '', 'Com DDI e DDD, só números (ex.: 5511999998888)'],
];

/* ============================================================
 * MENU DA PLANILHA
 * ============================================================ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📅 Agenda')
    .addItem('➕ Nova reserva', 'abrirNovaReserva')
    .addItem('✖ Cancelar reserva selecionada', 'cancelarSelecionada')
    .addSeparator()
    .addItem('⚙ Configurar planilha (1ª vez)', 'configurarPlanilha')
    .addToUi();
}

function abrirNovaReserva() {
  const html = HtmlService.createHtmlOutputFromFile('NovaReserva')
    .setWidth(440)
    .setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, 'Nova reserva');
}

function cancelarSelecionada() {
  const ui = SpreadsheetApp.getUi();
  const sh = SpreadsheetApp.getActiveSheet();
  const linha = sh.getActiveCell().getRow();
  if (sh.getName() !== ABA_RESERVAS || linha < 2) {
    ui.alert('Clique em uma linha da aba "Reservas" e tente de novo.');
    return;
  }
  const v = sh.getRange(linha, 1, 1, COLUNAS.length).getDisplayValues()[0];
  const resp = ui.alert('Cancelar reserva',
    'Cancelar a reserva de ' + v[COL.cliente] + ' em ' + v[COL.data] + ' às ' + v[COL.hora] + '?\nO horário volta a ficar livre no site.',
    ui.ButtonSet.YES_NO);
  if (resp === ui.Button.YES) sh.getRange(linha, COL.status + 1).setValue('Cancelado');
}

/** Chamadas pelo diálogo NovaReserva.html */
function dadosDialogo() {
  const cfg = lerConfig_();
  return { config: cfg, hoje: agoraLocal_(cfg.fuso).slice(0, 10) };
}

function horariosDoDia(iso) {
  const cfg = lerConfig_();
  const data = normData_(iso);
  if (!data) return [];
  return horariosLivres_(data, cfg, agoraLocal_(cfg.fuso), 0,
    lerOcupados_(data, data), lerBloqueios_(data, data));
}

function reservarPelaPlanilha(dados) {
  return criarReserva_(dados, 'Planilha');
}

/* ============================================================
 * API PARA O SITE (App da Web)
 * ============================================================ */

function doGet() {
  try {
    const cfg = lerConfig_();
    const agora = agoraLocal_(cfg.fuso);
    const hoje = agora.slice(0, 10);
    const limite = somaDias_(hoje, cfg.diasAFrente);
    return json_({
      ok: true,
      config: cfg,
      agora: agora,
      ocupados: lerOcupados_(hoje, limite),
      bloqueios: lerBloqueios_(hoje, limite),
    });
  } catch (err) {
    return json_({ ok: false, erro: 'Erro ao ler a agenda: ' + (err.message || err) });
  }
}

function doPost(e) {
  let dados;
  try {
    dados = JSON.parse(e.postData.contents);
  } catch (_) {
    return json_({ ok: false, erro: 'Dados inválidos.' });
  }
  // Campo "armadilha" invisível: robôs preenchem, pessoas não.
  if (dados.website) return json_({ ok: true, id: 'OK' });
  return json_(criarReserva_(dados, 'Site'));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 * REGRA DE NEGÓCIO
 * ============================================================ */

function criarReserva_(d, origem) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000); // impede que duas pessoas peguem o mesmo horário ao mesmo tempo
  } catch (_) {
    return { ok: false, erro: 'Sistema ocupado. Tente novamente em alguns segundos.' };
  }
  try {
    d = d || {};
    const cfg = lerConfig_();
    const data = normData_(d.data);
    const hora = normHora_(d.hora);
    const nome = texto_(d.nome, 80);
    const telefone = texto_(d.telefone, 30);
    const email = texto_(d.email, 100);
    const servico = texto_(d.servico, 80);
    const obs = texto_(d.obs, 500);

    if (!data || !hora) return { ok: false, erro: 'Escolha um dia e um horário.' };
    if (nome.length < 2) return { ok: false, erro: 'Informe o nome do cliente.' };
    if (telefone.replace(/\D/g, '').length < 8) return { ok: false, erro: 'Informe um telefone válido.' };
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, erro: 'E-mail inválido.' };

    const agora = agoraLocal_(cfg.fuso);
    const hoje = agora.slice(0, 10);
    if (origem === 'Site' && data > somaDias_(hoje, cfg.diasAFrente)) {
      return { ok: false, erro: 'Essa data ainda não está liberada para agendamento.' };
    }
    const antecedencia = origem === 'Site' ? cfg.antecedenciaHoras : 0;
    const livres = horariosLivres_(data, cfg, agora, antecedencia, lerOcupados_(data, data), lerBloqueios_(data, data));
    if (livres.indexOf(hora) < 0) {
      return { ok: false, codigo: 'OCUPADO', erro: 'Esse horário acabou de ser ocupado. Por favor, escolha outro.' };
    }

    const id = Utilities.getUuid().slice(0, 6).toUpperCase();
    const sh = abaReservas_();
    sh.appendRow([id, data, hora, seguro_(nome), seguro_(telefone), seguro_(email), seguro_(servico), seguro_(obs),
      'Confirmado', origem, new Date()]);
    SpreadsheetApp.flush();
    return { ok: true, id: id, data: data, hora: hora };
  } finally {
    lock.releaseLock();
  }
}

/** Mesma lógica usada no site (js/app.js) — mantenha as duas iguais. */
function horariosLivres_(iso, cfg, agora, antecedenciaHoras, ocupados, bloqueios) {
  if (cfg.dias.indexOf(DIAS[diaSemana_(iso)]) < 0) return [];
  const bl = bloqueios[iso] || [];
  if (bl.some(function (b) { return !b.ini; })) return [];
  const ocup = ocupados[iso] || [];
  const minimo = absMin_(agora.slice(0, 10), agora.slice(11, 16)) + antecedenciaHoras * 60;

  return gerarHorarios_(cfg).filter(function (h) {
    const a = hm_(h), b = a + cfg.duracao;
    if (absMin_(iso, h) < minimo) return false;
    if (bl.some(function (x) { return a < hm_(x.fim) && b > hm_(x.ini); })) return false;
    const usados = ocup.filter(function (o) { return a < hm_(o) + cfg.duracao && b > hm_(o); }).length;
    return usados < cfg.vagas;
  });
}

function gerarHorarios_(cfg) {
  const out = [];
  const fim = hm_(cfg.fechamento), d = cfg.duracao;
  const temPausa = cfg.pausaInicio && cfg.pausaFim;
  const pi = temPausa ? hm_(cfg.pausaInicio) : 0, pf = temPausa ? hm_(cfg.pausaFim) : 0;
  let t = hm_(cfg.abertura);
  while (t + d <= fim) {
    if (temPausa && t < pf && t + d > pi) { t = pf; continue; }
    out.push(hmStr_(t));
    t += d;
  }
  return out;
}

/* ============================================================
 * LEITURA DA PLANILHA
 * ============================================================ */

function planilha_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function abaReservas_() {
  const sh = planilha_().getSheetByName(ABA_RESERVAS);
  if (!sh) throw new Error('Aba "Reservas" não encontrada. Use o menu 📅 Agenda › Configurar planilha.');
  return sh;
}

function lerConfig_() {
  const sh = planilha_().getSheetByName(ABA_CONFIG);
  const linhas = sh ? sh.getDataRange().getDisplayValues() : [];
  const porRotulo = {};
  linhas.forEach(function (l) { porRotulo[String(l[0]).trim().toLowerCase()] = String(l[1]).trim(); });
  const c = {};
  CONFIG_CAMPOS.forEach(function (campo) {
    const v = porRotulo[campo[0].toLowerCase()];
    c[campo[1]] = v === undefined ? campo[2] : v;
  });
  const num = function (v, padrao) { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? padrao : n; };
  return {
    empresa: c.empresa || 'Agendamento',
    cor: /^#[0-9a-f]{6}$/i.test(c.cor) ? c.cor : '#0f766e',
    duracao: Math.max(5, Math.round(num(c.duracao, 60))),
    abertura: normHora_(c.abertura) || '08:00',
    fechamento: normHora_(c.fechamento) || '18:00',
    pausaInicio: normHora_(c.pausaInicio),
    pausaFim: normHora_(c.pausaFim),
    dias: normDias_(c.dias),
    vagas: Math.max(1, Math.round(num(c.vagas, 1))),
    antecedenciaHoras: Math.max(0, num(c.antecedenciaHoras, 0)),
    diasAFrente: Math.max(1, Math.round(num(c.diasAFrente, 30))),
    servicos: c.servicos ? c.servicos.split(/[,;]/).map(function (s) { return s.trim(); }).filter(String) : [],
    whatsapp: String(c.whatsapp || '').replace(/\D/g, ''),
    fuso: planilha_().getSpreadsheetTimeZone(),
  };
}

/** { 'aaaa-mm-dd': ['09:00', '14:00', ...] } — só data/hora, nada de dados pessoais. */
function lerOcupados_(de, ate) {
  const sh = abaReservas_();
  const out = {};
  if (sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, COLUNAS.length).getDisplayValues().forEach(function (l) {
    const data = normData_(l[COL.data]);
    const hora = normHora_(l[COL.hora]);
    const status = String(l[COL.status]).trim().toLowerCase();
    if (!data || !hora || data < de || data > ate) return;
    if (STATUS_QUE_LIBERA.indexOf(status) >= 0) return;
    (out[data] = out[data] || []).push(hora);
  });
  return out;
}

/** { 'aaaa-mm-dd': [{ini:'', fim:''}] } — ini vazio = dia inteiro bloqueado. */
function lerBloqueios_(de, ate) {
  const sh = planilha_().getSheetByName(ABA_BLOQUEIOS);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  const cfg = lerConfig_();
  sh.getRange(2, 1, sh.getLastRow() - 1, 4).getDisplayValues().forEach(function (l) {
    const inicio = normData_(l[0]);
    if (!inicio) return;
    const fimData = normData_(l[1]) || inicio;
    const ini = normHora_(l[2]);
    const fim = normHora_(l[3]) || (ini ? hmStr_(hm_(ini) + cfg.duracao) : '');
    for (let d = inicio, n = 0; d <= fimData && n < 400; d = somaDias_(d, 1), n++) {
      if (d < de || d > ate) continue;
      (out[d] = out[d] || []).push({ ini: ini, fim: fim });
    }
  });
  return out;
}

/* ============================================================
 * CONFIGURAÇÃO INICIAL DA PLANILHA
 * ============================================================ */

function configurarPlanilha() {
  const ss = planilha_();

  // --- Reservas
  let r = ss.getSheetByName(ABA_RESERVAS) || ss.insertSheet(ABA_RESERVAS, 0);
  r.getRange('B:B').setNumberFormat('dd/mm/yyyy');
  r.getRange('C:C').setNumberFormat('@');
  r.getRange('E:E').setNumberFormat('@');
  r.getRange('K:K').setNumberFormat('dd/mm/yyyy hh:mm');
  r.getRange(1, 1, 1, COLUNAS.length).setValues([COLUNAS])
    .setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
  r.setFrozenRows(1);
  [80, 95, 70, 180, 130, 180, 140, 220, 110, 80, 130].forEach(function (w, i) { r.setColumnWidth(i + 1, w); });
  r.getRange(2, COL.status + 1, r.getMaxRows() - 1, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).setAllowInvalid(false).build());
  const area = r.getRange(2, 1, r.getMaxRows() - 1, COLUNAS.length);
  r.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$I2="Cancelado"')
      .setFontColor('#9ca3af').setStrikethrough(true).setRanges([area]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$I2="Concluído"')
      .setBackground('#ecfdf5').setRanges([area]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$I2="Faltou"')
      .setBackground('#fef2f2').setRanges([area]).build(),
  ]);

  // --- Config
  let c = ss.getSheetByName(ABA_CONFIG);
  if (!c) {
    c = ss.insertSheet(ABA_CONFIG);
    c.getRange('B:B').setNumberFormat('@'); // mantém "08:00" como texto
    c.getRange(1, 1, 1, 3).setValues([['Configuração', 'Valor', 'Dica']])
      .setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
    c.getRange(2, 1, CONFIG_CAMPOS.length, 3).setValues(CONFIG_CAMPOS.map(function (x) { return [x[0], x[2], x[3]]; }));
    c.setFrozenRows(1);
    c.setColumnWidth(1, 230); c.setColumnWidth(2, 220); c.setColumnWidth(3, 380);
    c.getRange(2, 3, CONFIG_CAMPOS.length, 1).setFontColor('#6b7280').setFontStyle('italic');
  } else {
    const existentes = c.getDataRange().getDisplayValues().map(function (l) { return String(l[0]).trim().toLowerCase(); });
    CONFIG_CAMPOS.forEach(function (x) {
      if (existentes.indexOf(x[0].toLowerCase()) < 0) c.appendRow([x[0], x[2], x[3]]);
    });
  }

  // --- Bloqueios (feriados, férias, folgas)
  let b = ss.getSheetByName(ABA_BLOQUEIOS);
  if (!b) {
    b = ss.insertSheet(ABA_BLOQUEIOS);
    b.getRange('A:B').setNumberFormat('dd/mm/yyyy');
    b.getRange('C:D').setNumberFormat('@');
    b.getRange(1, 1, 1, 5).setValues([['Data', 'Até (opcional)', 'Início (opcional)', 'Fim (opcional)', 'Motivo']])
      .setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
    const hoje = agoraLocal_(ss.getSpreadsheetTimeZone()).slice(0, 10);
    const ano = Number(hoje.slice(0, 4)) + (hoje.slice(5) > '12-25' ? 1 : 0);
    b.appendRow([ano + '-12-25', '', '', '', 'Natal (exemplo: dia inteiro fechado)']);
    b.setFrozenRows(1);
    b.setColumnWidths(1, 4, 120); b.setColumnWidth(5, 320);
    b.getRange('F1').setValue('Vazio em Início = dia inteiro bloqueado. Preencha "Até" para bloquear vários dias (férias).')
      .setFontColor('#6b7280').setFontStyle('italic');
  }

  // Remove a aba vazia padrão, se existir
  ['Página1', 'Sheet1', 'Planilha1'].forEach(function (nome) {
    const s = ss.getSheetByName(nome);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });

  ss.setActiveSheet(r);
  try {
    SpreadsheetApp.getUi().alert('Pronto! ✅',
      'Abas criadas: Reservas, Config e Bloqueios.\n\nAjuste os horários na aba "Config" e use o menu 📅 Agenda › Nova reserva para agendar pela planilha.',
      SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (_) {
    Logger.log('Planilha configurada. Recarregue a planilha para ver o menu 📅 Agenda.');
  }
}

/* ============================================================
 * UTILITÁRIOS
 * ============================================================ */

function pad_(n) { return (n < 10 ? '0' : '') + n; }
function hm_(h) { const p = String(h).split(':'); return Number(p[0]) * 60 + Number(p[1]); }
function hmStr_(m) { return pad_(Math.floor(m / 60)) + ':' + pad_(m % 60); }
function isoUTC_(iso) { const p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
function somaDias_(iso, n) { return new Date(isoUTC_(iso) + n * 864e5).toISOString().slice(0, 10); }
function diaSemana_(iso) { return new Date(isoUTC_(iso)).getUTCDay(); }
function absMin_(iso, h) { return isoUTC_(iso) / 6e4 + hm_(h); }
function agoraLocal_(fuso) { return Utilities.formatDate(new Date(), fuso, "yyyy-MM-dd'T'HH:mm"); }

/** Aceita "2026-12-10" ou "10/12/2026" → "2026-12-10" */
function normData_(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + pad_(+m[2]) + '-' + pad_(+m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + pad_(+m[2]) + '-' + pad_(+m[1]);
  return '';
}

/** Aceita "9:00", "09:00:00", "9h00" → "09:00" */
function normHora_(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})\s*[:hH]\s*(\d{2})/);
  if (!m || +m[1] > 23 || +m[2] > 59) return '';
  return pad_(+m[1]) + ':' + m[2];
}

function normDias_(v) {
  const lista = String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[\s,;]+/).map(function (d) { return d.slice(0, 3); })
    .filter(function (d) { return DIAS.indexOf(d) >= 0; });
  return lista.length ? lista : ['seg', 'ter', 'qua', 'qui', 'sex'];
}

function texto_(v, max) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max); }

/** Evita que um texto digitado vire fórmula na planilha. */
function seguro_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }

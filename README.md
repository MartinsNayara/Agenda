# 📅 Agenda Online — reservas pelo site + Google Planilhas

Site de agendamento que roda **de graça no GitHub Pages** e usa uma **planilha do Google como banco de dados**.
Sem servidor, sem mensalidade, sem banco de dados para manter.

```
 Cliente / Atendente                     Empresa
 ┌──────────────────┐    lê horários   ┌──────────────────┐    ┌───────────────────────┐
 │  Site (GitHub    │ ───────────────▶ │  Google Apps     │ ──▶│  Planilha Google      │
 │  Pages)          │ ◀─────────────── │  Script (API)    │ ◀──│  Reservas | Config |  │
 │  calendário +    │   grava reserva  │                  │    │  Bloqueios            │
 │  horários livres │                  └──────────────────┘    │  menu 📅 Agenda       │
 └──────────────────┘                                          └───────────────────────┘
```

## O que a proposta melhora

| Pedido original | Como ficou |
|---|---|
| Reservar a partir de uma planilha | A planilha é a fonte única: tudo que entra pelo site cai lá, e tudo que é editado lá aparece no site. |
| "Onde clicar e adicionar" | Menu **📅 Agenda › Nova reserva** dentro da planilha abre uma janela com calendário e **só os horários livres**. |
| Mostrar horários disponíveis pelo calendário | Site com calendário mensal: dias com vaga ficam destacados, dias lotados aparecem marcados, horários separados em Manhã/Tarde/Noite. |
| — | **Sem configuração no código**: horários, duração, pausa de almoço, dias da semana, serviços, nome e cor ficam na aba **Config**. |
| — | **Sem reserva duplicada**: o servidor confere a vaga de novo, com trava, no momento de salvar. |
| — | **Feriados e férias** na aba **Bloqueios**. **Cancelar** libera o horário automaticamente. |
| — | **Vários profissionais**: "Vagas por horário" = quantos clientes no mesmo horário. |
| — | Cliente recebe código da reserva, botão **Adicionar ao Google Agenda** e (opcional) **Avisar no WhatsApp**. |
| — | **Privacidade**: o site nunca recebe nome/telefone de outros clientes, só os horários ocupados. |

---

## Estrutura dos arquivos

```
agenda-online/
├── index.html              ← página do site
├── css/style.css           ← visual
├── js/config.js            ← ÚNICO arquivo que você edita (cola a URL da API)
├── js/app.js               ← lógica do calendário
└── apps-script/
    ├── Codigo.gs           ← cola no Apps Script da planilha
    └── NovaReserva.html    ← janela "Nova reserva" da planilha
```

> 💡 Abra o `index.html` no navegador antes de tudo: sem a URL configurada ele roda em **modo demonstração**, com dados fictícios.

---

## Passo a passo (cerca de 15 minutos)

### 1. Criar a planilha e o script
1. Crie uma planilha nova em <https://sheets.new> (dê um nome, ex.: *Agenda da Empresa*).
2. Confira em **Arquivo › Configurações** se *Localidade* = **Brasil** e o *Fuso horário* está correto.
3. Vá em **Extensões › Apps Script**.
4. Apague o conteúdo de `Código.gs` e cole todo o arquivo **`apps-script/Codigo.gs`**.
5. Clique em **＋ › HTML**, dê o nome **`NovaReserva`** (exatamente assim) e cole o arquivo **`apps-script/NovaReserva.html`**.
6. Clique em **💾 Salvar**.

### 2. Montar as abas automaticamente
1. No Apps Script, escolha a função **`configurarPlanilha`** na barra de cima e clique em **▶ Executar**.
2. Autorize o acesso (*Revisar permissões › sua conta › Avançado › Acessar projeto*). É o seu próprio script.
3. Volte à planilha e recarregue a página: vão aparecer as abas **Reservas**, **Config**, **Bloqueios** e o menu **📅 Agenda**.
4. Ajuste a aba **Config** (nome da empresa, horários, serviços etc.).

### 3. Publicar a API (App da Web)
1. No Apps Script: **Implantar › Nova implantação**.
2. Em *Tipo*, clique na engrenagem ⚙ e escolha **App da Web**.
3. *Executar como*: **Eu** · *Quem pode acessar*: **Qualquer pessoa**.
4. Clique em **Implantar** e **copie a URL** (termina com `/exec`).
5. Teste: cole a URL no navegador. Deve aparecer um texto começando com `{"ok":true,...`.

### 4. Ligar o site à planilha
Abra `js/config.js` e cole a URL:
```js
window.AGENDA_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfy..../exec",
};
```

### 5. Publicar no GitHub Pages
1. Crie um repositório em <https://github.com/new> (ex.: `agenda`), **público**.
2. **Add file › Upload files** e arraste todo o conteúdo da pasta (`index.html`, `css/`, `js/`…). Clique em **Commit changes**.
3. **Settings › Pages** › *Source*: **Deploy from a branch** › *Branch*: **main** / **(root)** › **Save**.
4. Em 1–2 minutos o site estará em `https://SEU-USUARIO.github.io/agenda/`.

Pronto! Mande esse link para os clientes (bio do Instagram, WhatsApp Business, Google Meu Negócio…).

---

## Uso no dia a dia

| Tarefa | Como fazer |
|---|---|
| Agendar pelo telefone/balcão | Planilha › **📅 Agenda › Nova reserva** (ou pelo próprio site) |
| Cancelar | Clique na linha › **📅 Agenda › Cancelar reserva selecionada** (ou mude o Status para *Cancelado*) |
| Remarcar | Edite a Data/Horário na linha da reserva |
| Marcar atendimento | Status *Concluído* ou *Faltou* (as cores mudam sozinhas) |
| Feriado / folga | Aba **Bloqueios**: só a Data → dia inteiro fechado |
| Férias | Aba **Bloqueios**: Data + **Até** |
| Bloquear só um período | Aba **Bloqueios**: Data + Início + Fim (ex.: 14:00 a 16:00) |
| Mudar horários, serviços, cor | Aba **Config** — o site atualiza sozinho |

Datas na planilha: `dd/mm/aaaa`. Horários: `HH:MM` (ex.: `09:00`).

## Configurações (aba Config)

| Configuração | Exemplo | Para que serve |
|---|---|---|
| Nome da empresa | Studio Bella | Título do site |
| Cor do site | #0f766e | Cor principal (hexadecimal) |
| Duração do atendimento (min) | 60 | Tamanho de cada horário |
| Abertura / Fechamento | 08:00 / 18:00 | Expediente |
| Pausa - início / fim | 12:00 / 13:00 | Almoço (deixe vazio se não tiver) |
| Dias de atendimento | seg,ter,qua,qui,sex,sab | Dias abertos |
| Vagas por horário | 2 | Ex.: 2 profissionais = 2 clientes no mesmo horário |
| Antecedência mínima (horas) | 2 | Cliente não marca em cima da hora pelo site |
| Dias liberados à frente | 30 | Até onde o calendário vai |
| Serviços | Corte, Barba, Coloração | Lista no formulário (vazio = não pergunta) |
| WhatsApp da empresa | 5511999998888 | Mostra o botão "Avisar no WhatsApp" após agendar |

---

## Dúvidas comuns

**Alterei o `Codigo.gs` e o site não mudou.**
Depois de editar o script, vá em **Implantar › Gerenciar implantações › ✏️ Editar › Versão: Nova versão › Implantar**. Assim a URL continua a mesma.

**O site mostra "Não foi possível carregar a agenda".**
Confira se a URL em `js/config.js` termina com `/exec` e se o acesso está como *Qualquer pessoa*.

**Duas pessoas podem pegar o mesmo horário?**
Não. O script trava a gravação e confere a vaga de novo antes de salvar. Quem chegar depois recebe "horário acabou de ser ocupado" e o calendário é atualizado.

**Os dados dos clientes ficam públicos?**
Não. A planilha continua privada. A API só devolve **quais horários estão ocupados**, sem nomes ou telefones.

**Limites.** O Google Apps Script gratuito aguenta com folga o volume de um negócio pequeno/médio (milhares de acessos por dia). Como qualquer formulário público, alguém mal-intencionado poderia enviar reservas falsas; há um campo-armadilha anti-robô, e qualquer reserva indevida pode ser cancelada na planilha.

**Domínio próprio** (ex.: `agenda.suaempresa.com.br`): em **Settings › Pages › Custom domain**.

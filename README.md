# TOUKO — chat em tempo real

Aplicação de chat estilo Discord: contas com email e password, servidores com convite, canais de texto,
mensagens diretas, presença online, reações, edição/remoção de mensagens, indicador "a escrever…" e
**chamadas de voz e vídeo** (microfone, áudio, câmara e partilha de ecrã) em canais de voz, perfil com foto, anexos,
cargos (dono/admin/membro), expulsar e banir, menções com @, definições (microfone, sons, notificações, 6 temas)
recuperação de password / verificação de email e **6 jogos a dois** (galo, memória, xadrez, sudoku, minhoca e ténis 2D).

**Stack:** Node.js · Express · Socket.IO · PostgreSQL · Bootstrap 5 · JavaScript (sem frameworks).

## Correr localmente

```bash
npm install
npm run dev      # compila o cliente (client/ -> public/) e arranca em http://localhost:3000
npm test         # teste ponta-a-ponta (2 utilizadores, Socket.IO, DMs, permissões)
```
Sem `DATABASE_URL` usa uma base de dados em memória (perde os dados ao reiniciar) — ideal para desenvolver.

## Estrutura

```
touko/
├── server.js            # Express + Socket.IO + segurança (helmet) + /health
├── build.js             # junta e minifica o cliente para public/
├── package.json
├── src/
│   ├── db.js            # PostgreSQL (esquema + consultas)
│   ├── auth.js          # bcrypt + JWT em cookie httpOnly
│   ├── routes.js        # API REST (/api/...)
│   ├── sockets.js       # eventos Socket.IO + presença
│   ├── voice.js         # chamadas: sinalização WebRTC (porteiro + correio, sem media)
│   ├── games/           # jogos: index.js (gestor/árbitro) + galo, memoria, xadrez, sudoku, minhoca, tenis
│   ├── routes-account.js# perfil, avatar, password, anexos (/api/files)
│   ├── routes-admin.js  # cargos, expulsar, banir, sair/apagar servidor
│   ├── mail.js          # emails de confirmação/recuperação (API Brevo ou Resend)
│   ├── files.js         # tipo real dos ficheiros pelos bytes (só imagens, PDF e texto)
│   ├── validate.js      # validação/sanitização de entradas
│   └── limits.js        # rate limiting
├── client/              # código-fonte legível do cliente
│   ├── index.html
│   ├── css/style.css    # paleta "Atelier" (dark) e "Papel Antigo" (light) em variáveis CSS
│   ├── images/          # logo-touko.jpeg, favicon-default.jpeg, favicon-unread.jpeg
│   └── js/
│       ├── client.js
│       ├── games.js     # menu 🎮, salas de espera e tabuleiros
│       ├── voice.js     # WebRTC (malha): microfone, áudio, câmara, ecrã
│       ├── settings.js  # definições: conta, voz e áudio, notificações, temas
│       ├── admin.js     # definições do servidor (membros, cargos, bans)
│       └── ui.js        # utilitários partilhados
├── public/              # gerado por `npm run build` (é só isto que o browser recebe)
└── test/smoke.js
```

## Eventos Socket.IO

| Evento | Direção | Descrição |
|---|---|---|
| `message:send` / `message:new` | cliente→servidor / servidor→canal | envio e receção de mensagens |
| `message:edit` / `message:edited` | idem | editar a própria mensagem |
| `message:delete` / `message:deleted` | idem | apagar (autor ou dono do servidor) |
| `reaction:toggle` / `reaction:update` | idem | reações com emoji |
| `typing` | cliente→outros do canal | "X está a escrever…" |
| `presence` | servidor→servidores/DMs | utilizador entrou/saiu |
| `channel:created`, `member:joined`, `dm:created` | servidor→clientes | atualizações em tempo real |

## Jogos

Botão 🎮 junto ao campo de mensagens (canais de texto e mensagens diretas). Quem cria o jogo fica numa sala de espera visível no canal;
o primeiro a clicar em "Entrar" joga contra ele. Cada pessoa só está num jogo de cada vez.

| Jogo | Como se joga |
|---|---|
| Galo | 3 em linha |
| Memória | 8 pares; acertar repete a vez |
| Xadrez | todas as regras (xeque, mate, afogamento, roque, en passant, promoção) via `chess.js` |
| Sudoku | corrida no mesmo puzzle (solução única); 5 erros = derrota |
| Minhoca | tempo real; 10 frutos ganha; setas/WASD ou botões no ecrã |
| Ténis 2D | tempo real; primeiro a 5 pontos; W/S, setas ou rato/dedo |

**O servidor é o árbitro:** a identidade de quem joga vem da sessão (um `userId` enviado pelo cliente é ignorado); cada jogada é validada
(turno, tipos, regras, promoção só a dama/torre/bispo/cavalo); as cartas escondidas da memória e a solução do sudoku nunca são enviadas;
a física da minhoca e do ténis corre no servidor (a velocidade do raquete é limitada); quem sai, cai ou é expulso/banido perde de imediato
e o adversário não fica à espera; há limites de jogos por pessoa, por minuto e em tempo real em simultâneo.

## Design

Estética "Dark Academia / Atelier clássico": carvão, marfim e dourado âmbar, com serifa nos títulos. As cores estão todas em variáveis
CSS (`--bg-base`, `--bg-surface`, `--accent-primary`...) no início de `client/css/style.css`, com dois temas oficiais (`dark` e `light`,
este chamado "Papel Antigo") e quatro opcionais em Definições → Aparência. O logótipo faz de botão "Início" na barra de servidores e
o favicon passa a ter um ponto vermelho quando há mensagens por ler (`/images/favicon-unread.jpeg`). Para mudar as imagens, substitui
os ficheiros em `client/images/` e corre `npm run build`.

## Contas, emails e perfil

- **Verificação de email e recuperação de password** enviam emails por **API HTTP** (o Render grátis bloqueia SMTP).
  Recomendado: [Brevo](https://www.brevo.com) (grátis, 300/dia): cria conta, valida o teu email como *remetente*, cria uma API key e define
  `BREVO_API_KEY`, `MAIL_FROM` (o email validado) e `APP_URL` (ex.: `https://touko.onrender.com`, sem barra final).
  Sem fornecedor configurado, em desenvolvimento o email aparece na **consola do servidor** (copia o link de lá).
- `REQUIRE_EMAIL_VERIFICATION=true` obriga a confirmar o email antes de entrar (por defeito não obriga; fica um aviso).
- Os links de email usam `APP_URL` e nunca o cabeçalho Host (evita "password reset poisoning"); os tokens são de uso único,
  guardados só como hash, e expiram (1 h recuperar password, 24 h confirmar email). Mudar/recuperar a password termina todas as sessões.
- **Foto de perfil e anexos** (imagens, PDF e texto até 5 MB) ficam na base de dados e só se obtêm por `/api/files/:id`,
  com verificação de sessão e de pertença ao canal. O tipo é verificado pelos **bytes** (SVG, HTML e executáveis são recusados)
  e a resposta leva `nosniff` + CSP `sandbox`. Anexos nunca enviados são apagados após 1 hora.
- **Cargos:** dono > admin > membro. Só se atua sobre quem tem cargo inferior. Admin cria canais, expulsa, bane e apaga mensagens;
  só o dono promove admins e apaga o servidor. Expulsar/banir remove de imediato das salas e das chamadas.
- **Menções:** `@nome` realça a mensagem, avisa a pessoa (e notifica o sistema se ela autorizou, com o separador em segundo plano).

## Chamadas de voz e vídeo

- Tecnologia: WebRTC em **malha** (cada pessoa liga-se diretamente às outras). O áudio/vídeo não passa pelo servidor,
  que só reencaminha a sinalização (SDP/ICE) entre membros da mesma chamada. Máximo de **6 pessoas** por chamada.
- Entrar: clica num canal 🔊. Controlos: 🎤 microfone · 🎧 áudio (ao desligar, também cala o microfone) · 📷 câmara · 🖥️ ecrã · 📞 sair.
- Exige **HTTPS** (o Render já dá) ou `localhost`. A partilha de ecrã só funciona em computador (os browsers de telemóvel não a permitem).
- Segurança: só entra quem é membro do servidor (confirmado na BD); só se sinaliza para quem está na mesma chamada; mensagens de
  sinalização validadas e com limite de tamanho/ritmo; quem sai, cai ou se desliga é removido de imediato e a chamada fecha-se
  no ecrã dos outros. Nota: numa ligação direta os participantes podem ver o IP uns dos outros (é inerente ao WebRTC).
- **TURN** (opcional): por defeito usa servidores STUN públicos. Se alguém não conseguir ligar (algumas redes móveis/escolas),
  define `ICE_SERVERS` com um servidor TURN (ex.: conta grátis em metered.ca):
  `ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:HOST:443","username":"...","credential":"..."}]`

## Pôr online 24/7 (grátis)

1. **GitHub**: cria um repositório **privado** e faz push do projeto (o código-fonte fica só contigo).
2. **Base de dados**: cria um projeto grátis em [neon.tech](https://neon.tech) (ou Supabase) e copia a *connection string* Postgres.
3. **Render** → *New Web Service* → liga o repositório:
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Environment: `DATABASE_URL` (da Neon) e `JWT_SECRET` (uma frase longa aleatória)
4. **Sempre acordado**: o plano grátis do Render adormece após ~15 min sem pedidos. Cria um monitor grátis em
   [uptimerobot.com](https://uptimerobot.com) a chamar `https://O-TEU-SITE.onrender.com/health` de 5 em 5 minutos.

## Sobre o código ser visível no browser

O browser precisa de receber o HTML/CSS/JS do cliente para o executar, por isso **nenhum site consegue esconder
totalmente o seu código de interface**. O que este projeto faz:

- O cliente chega minificado e num único ficheiro, **sem source maps** e sem listar `node_modules`.
- Toda a lógica que importa (autenticação, permissões, base de dados, segredos) está no servidor e **nunca é enviada**.
- `server.js` e `src/` não estão acessíveis por URL (só `public/` é servida).
- Mantém o repositório GitHub **privado** e os segredos só nas variáveis de ambiente.

## Segurança implementada

Passwords com bcrypt · sessão em cookie `httpOnly` + `SameSite` · limite de tentativas no login/registo ·
limite de mensagens por ligação · verificação de pertença a cada canal/DM · texto sempre inserido como texto
(sem XSS) · cabeçalhos e CSP via helmet.

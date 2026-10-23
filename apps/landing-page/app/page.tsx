import { ChargeSlip } from "./charge-slip";
import { PanelRow } from "./panel-row";

const APP_URL = "https://app.brismarppay.com.br";
const REGISTER_URL = `${APP_URL}/register`;
const LOGIN_URL = `${APP_URL}/login`;
const CONTACT_EMAIL = "suportebrismarp@gmail.com";
const CONTACT_URL = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Condições comerciais Brismarp Pay")}`;

/** Fotografias e vídeo de acervos abertos: o mundo dos pagamentos, nunca clientes ou equipamentos da Brismarp. */
const CREDITS = [
  ["Maquininha com cartão de débito", "VulcanSphere, Wikimedia Commons, CC BY 4.0", "https://commons.wikimedia.org/w/index.php?curid=189683999"],
  ["Autoatendimento com pagamento por cartão", "jaygooby, Flickr, CC BY 2.0", "https://www.flickr.com/photos/99564668@N00/2055347396"],
  ["Leitor de cartão no caixa do supermercado", "Syced, Wikimedia Commons, CC0", "https://commons.wikimedia.org/wiki/File:LaCuCa_card_reader_-_payment_terminal_at_supermarket_register.jpg"],
  ["Maquininha exibindo QR Code de pagamento", "VulcanSphere, Wikimedia Commons, CC BY 4.0", "https://commons.wikimedia.org/w/index.php?curid=188185621"],
  ["Pagamento pelo celular", "Richard Tanzer Fotografie / VeroPay, Wikimedia Commons, CC BY-SA 3.0", "https://commons.wikimedia.org/w/index.php?curid=30108565"],
  ["Boletos bancários (recorte)", "Senado Federal, Wikimedia Commons, CC BY 2.0", "https://commons.wikimedia.org/w/index.php?curid=71731823"],
  ["Leitor de cartão por aproximação", "Daylon124, Wikimedia Commons, CC0", "https://commons.wikimedia.org/w/index.php?curid=61218223"],
  ["Rack de servidores em data center", "Derrick Coetzee, Wikimedia Commons, CC0", "https://commons.wikimedia.org/w/index.php?curid=17460421"],
  ["Animação de pagamentos eletrônicos (trecho recortado, sem áudio)", "ZDF/Terra X, F. Siegwart, A. Palluck, M. Heß, Wikimedia Commons, CC BY 4.0", "https://commons.wikimedia.org/wiki/File:Wie_funktioniert_elektronische_Bezahlung%3F.webm"],
] as const;

const FAQ = [
  [
    "Preciso ser desenvolvedor?",
    "Não. Pelo painel você cadastra clientes, cria cobranças, estorna e acompanha o extrato. A API serve quem quer fazer o mesmo de dentro do próprio sistema.",
  ],
  [
    "Quais meios de pagamento?",
    "Pix com QR Code e copia e cola, boleto com link da fatura e cartão de crédito em até 12 parcelas. A disponibilidade depende da análise da sua empresa e do processador de pagamentos.",
  ],
  [
    "Quanto custa?",
    `As condições comerciais dependem do perfil da sua operação. Escreva para ${CONTACT_EMAIL} e a equipe responde com a proposta para a sua empresa.`,
  ],
  [
    "Como a empresa é aprovada?",
    "No cadastro, o CNPJ é conferido pelo dígito verificador e você aceita os termos. A análise é feita pela equipe da Brismarp, sem aprovação automática, e o andamento aparece no painel.",
  ],
  [
    "Dá para testar antes?",
    "Sim. Chaves de sandbox criam cobranças de teste, e o painel avisa com uma faixa no topo sempre que você está no ambiente de testes.",
  ],
  [
    "E se a mesma cobrança for enviada duas vezes?",
    "Com a mesma chave de idempotência, a API devolve a cobrança que já existe. Uma queda de rede no meio do pedido não vira cobrança em dobro.",
  ],
] as const;

function Mark() {
  return (
    <svg className="mark" width="22" height="26" viewBox="0 0 34 36" aria-hidden="true">
      <path d="M7 3h12a7 7 0 0 1 0 14H7zM7 19h12a7 7 0 0 1 0 14H7z" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M7 10h7M7 26h7" stroke="currentColor" strokeWidth="3" />
    </svg>
  );
}

export default function Home() {
  return (
    <>
      <a className="skip-link" href="#conteudo">
        Ir para o conteúdo
      </a>
      <main id="conteudo" className="page">
        <section className="hero" id="inicio" aria-labelledby="hero-title">
          <header className="topbar">
            <a className="wordmark" href="#inicio" aria-label="Brismarp Pay, início">
              <Mark />
              Brismarp Pay
            </a>
            <nav aria-label="Navegação principal">
              <a className="link" href="#painel">Painel</a>
              <a className="link" href="#cobranca">API</a>
              <a className="link" href="#duvidas">Dúvidas</a>
              <a className="link topbar-login" href={LOGIN_URL}>Entrar</a>
            </nav>
          </header>

          <div className="hero-field">
            <h1 id="hero-title" className="hero-title">
              Pix, boleto
              <br />e cartão
            </h1>
            <figure className="hero-arch">
              <img
                src="/acervo/maquininha-cartao.jpg"
                width="1100"
                height="1432"
                alt="Maquininha de pagamento com um cartão de débito inserido"
                fetchPriority="high"
                decoding="async"
              />
            </figure>
          </div>
          <div className="hero-band">
            <p className="hero-lede">
              Cobre pelo painel ou pela API. Cada cobrança fica registrada do pedido ao extrato, linha por linha.
            </p>
            <a className="button button-lime" href={REGISTER_URL}>
              Abrir conta
            </a>
          </div>
        </section>

        <section className="intro" aria-label="Como a Brismarp Pay registra cada cobrança">
          <p className="intro-statement" data-reveal>
            Nenhuma cobrança é apagada ou reescrita: cada mudança vira uma linha nova no histórico, e o saldo é sempre
            a soma do que aconteceu.
          </p>
          <figure className="intro-photo intro-photo-a" data-reveal style={{ ["--i" as string]: 1 }}>
            <img
              src="/acervo/autoatendimento.jpg"
              width="1024"
              height="768"
              alt="Caixa de autoatendimento com leitor de cartão e tela de pagamento"
              loading="lazy"
              decoding="async"
            />
          </figure>
          <figure className="intro-photo intro-photo-b" data-reveal style={{ ["--i" as string]: 2 }}>
            <img
              src="/acervo/leitor-supermercado.jpg"
              width="1000"
              height="754"
              alt="Leitor de cartão e impressora de comprovante no caixa de um supermercado"
              loading="lazy"
              decoding="async"
            />
          </figure>
        </section>

        <section className="showcase-section" id="painel" aria-labelledby="painel-title">
          <h2 id="painel-title" className="sr-only">
            O painel
          </h2>
          <PanelRow />
        </section>

        <section className="process" id="cobranca" aria-labelledby="cobranca-title">
          <ChargeSlip
            intro={
              <>
                <h2 id="cobranca-title" className="head" data-reveal>
                  A vida de
                  <br />
                  uma cobrança
                </h2>
                <p data-reveal style={{ ["--i" as string]: 1 }}>
                  Escolha o meio e o valor. O recibo imprime o que acontece com essa cobrança, e embaixo está a mesma
                  cobrança como pedido à API.
                </p>
              </>
            }
          />
        </section>

        <section className="specimens" id="recursos" aria-labelledby="recursos-title">
          <div className="specimens-copy">
            <h2 id="recursos-title" className="head" data-reveal>
              O que vem na conta
            </h2>
            <p data-reveal style={{ ["--i" as string]: 1 }}>
              Seis coisas que o painel e a API fazem hoje, para a mesma empresa e o mesmo extrato.
            </p>
          </div>
          <div className="specimens-grid">
            <figure className="specimen" data-reveal>
              <div className="tile tile-a">
                <img src="/acervo/maquininha-qr-code.jpg" width="1000" height="1182" alt="Maquininha exibindo um QR Code de pagamento na tela" loading="lazy" decoding="async" />
              </div>
              <figcaption>
                <strong>Pix</strong>
                <span>QR Code e copia e cola gerados com a cobrança.</span>
              </figcaption>
            </figure>
            <figure className="specimen specimen-wide" data-reveal style={{ ["--i" as string]: 1 }}>
              <div className="tile tile-b">
                <img src="/acervo/pagamento-celular.jpg" width="1400" height="1044" alt="Cliente apresenta no celular um código de barras lido pelo caixa" loading="lazy" decoding="async" />
              </div>
              <figcaption>
                <strong>Clientes</strong>
                <span>Cadastro com busca por nome, documento ou e-mail, e o histórico de cada um.</span>
              </figcaption>
            </figure>
            <figure className="specimen" data-reveal style={{ ["--i" as string]: 2 }}>
              <div className="tile tile-c">
                <img src="/acervo/boletos-bancarios.jpg" width="800" height="1066" alt="Boletos bancários impressos com código de barras" loading="lazy" decoding="async" />
              </div>
              <figcaption>
                <strong>Boleto</strong>
                <span>Link do boleto e da fatura pronto para mandar ao cliente.</span>
              </figcaption>
            </figure>
            <figure className="specimen" data-reveal>
              <div className="tile tile-c">
                <img src="/acervo/leitor-aproximacao.jpg" width="900" height="1200" alt="Leitor de cartão com pagamento por aproximação" loading="lazy" decoding="async" />
              </div>
              <figcaption>
                <strong>Cartão</strong>
                <span>Crédito em até 12 parcelas, com fatura gerada para o cliente pagar.</span>
              </figcaption>
            </figure>
            <figure className="specimen" data-reveal style={{ ["--i" as string]: 1 }}>
              <div className="tile tile-a">
                <img src="/acervo/servidores.jpg" width="900" height="1354" alt="Rack de servidores com cabos de rede em um data center" loading="lazy" decoding="async" />
              </div>
              <figcaption>
                <strong>Chaves de API</strong>
                <span>Escopos por chave: cada integração acessa só o que precisa.</span>
              </figcaption>
            </figure>
            <figure className="specimen specimen-wide" data-reveal style={{ ["--i" as string]: 2 }}>
              <div className="tile tile-b">
                <video data-loop muted loop playsInline preload="metadata" poster="/acervo/transacoes-poster.jpg" width="854" height="480" aria-hidden="true">
                  <source src="/acervo/transacoes.webm" type="video/webm" />
                </video>
              </div>
              <figcaption>
                <strong>Extrato</strong>
                <span>Saldo e lançamentos por período, no painel e pela API.</span>
              </figcaption>
            </figure>
          </div>
        </section>

        <section className="faq" id="duvidas" aria-labelledby="duvidas-title">
          <div className="faq-band faq-head">
            <h2 id="duvidas-title" data-reveal>
              Dúvidas
            </h2>
          </div>
          {FAQ.map(([question, answer], index) => (
            <div className={`faq-band ${index % 2 ? "faq-alt" : ""}`} key={question}>
              <h3 data-reveal>{question}</h3>
              <p data-reveal style={{ ["--i" as string]: 1 }}>
                {answer}
              </p>
            </div>
          ))}
        </section>

        <a className="cta" href={REGISTER_URL}>
          <span className="cta-note">Abra sua conta, informe o CNPJ e acompanhe a análise pelo painel.</span>
          <svg className="cta-arrow" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">
            <path d="M12 36 36 12M16 12h20v20" fill="none" stroke="currentColor" strokeWidth="4" />
          </svg>
          <svg className="cta-word" viewBox="0 0 1000 250" preserveAspectRatio="xMidYMax meet" role="img" aria-label="Começar">
            <text x="0" y="238" textLength="1000" lengthAdjust="spacingAndGlyphs">
              COMEÇAR
            </text>
          </svg>
        </a>
      </main>

      <footer className="footer">
        <div className="footer-cols">
          <div>
            <p>Contato</p>
            <a className="link" href={CONTACT_URL}>
              {CONTACT_EMAIL}
            </a>
          </div>
          <div>
            <p>Página</p>
            <a className="link" href="#painel">Painel</a>
            <a className="link" href="#cobranca">API</a>
            <a className="link" href="#recursos">Recursos</a>
            <a className="link" href="#duvidas">Dúvidas</a>
          </div>
          <div>
            <p>Conta</p>
            <a className="link" href={LOGIN_URL}>Entrar</a>
            <a className="link" href={REGISTER_URL}>Abrir conta</a>
          </div>
          <div className="footer-credits">
            <p>Imagens de acervos abertos</p>
            <ul>
              {CREDITS.map(([title, who, url]) => (
                <li key={url}>
                  <a className="link" href={url}>
                    {title}
                  </a>
                  , {who}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="footer-mark">
          <svg viewBox="0 0 1000 150" role="img" aria-label="Brismarp Pay">
            <text x="0" y="138" textLength="1000" lengthAdjust="spacingAndGlyphs">
              BRISMARP PAY
            </text>
          </svg>
          <p className="footer-legal">
            © 2026 Brismarp Pay. Uma iniciativa Brismarp. As fotografias e o vídeo vêm de acervos abertos e não mostram
            clientes nem equipamentos da Brismarp.
          </p>
        </div>
      </footer>
    </>
  );
}

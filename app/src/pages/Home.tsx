import samples from "../samples.json";

/** Each sample's trail in miniature. The full version is on the statement itself. */
const SAMPLES = [
  { link: samples.honest.link, title: "An honest statement", text: "Two clients paid a freelancer, and both confirmed it was for work.", back: null, level: "ok" },
  { link: samples.looped.link, title: "Money going in a circle", text: "The freelancer sent money to a friend, the friend passed it to a “client”, and the client paid it back as income.", back: "Money back through a friend", level: "warning" },
  { link: samples.lookalike.link, title: "A token with a borrowed name", text: "Paid in something called USDC that isn't the real one. Anyone can create a token with that name.", back: null, level: "problem" },
] as const;

export const Home = () => (
  <>
    <header className="hero">
      <h1>Show where your income came from, and let anyone check it</h1>
      <p className="lead">Paidtrail turns the USDC and EURC you were paid on Stellar into an income statement. Your landlord or visa officer opens a link, and their browser follows the money for signs that the income was faked.</p>
      <p className="actions"><a className="button" href="/create">Create a statement</a><a className="button plain" href="/check">Check any account</a></p>
    </header>
    <section className="samples">
      <h2>Open a sample</h2>
      <p>These are real payments on Stellar's test network, all made in December 2026. No wallet needed.</p>
      <ul>
        {SAMPLES.map((s) => (
          <li key={s.title}>
            <a href={s.link} className="sample">
              <span className="sample-words"><strong>{s.title}</strong><span>{s.text}</span></span>
              <span className={`mini mini-${s.level}`} aria-hidden="true">
                <span className="mini-node">Client</span><span className="mini-wire" /><span className="mini-node">Freelancer</span>
                {s.back && <span className="mini-back">{s.back}</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
    <section className="how">
      <h2>How it works</h2>
      <ol>
        <li><strong>The freelancer</strong> picks the payments that were income and publishes the statement from their own account.</li>
        <li><strong>Each payer</strong> can confirm, once, that their payments were for work.</li>
        <li><strong>The reader</strong> opens the link. Everything is read from Stellar again, so an edited statement fails.</li>
      </ol>
    </section>
  </>
);

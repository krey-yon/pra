const PROVIDERS = [
  "OpenAI",
  "Anthropic",
  "Google Gemini",
  "DeepSeek",
  "OpenRouter",
  "Groq",
  "Ollama / vLLM",
] as const;

export function Providers() {
  return (
    <section
      id="providers"
      aria-labelledby="providers-heading"
      className="scroll-mt-16 border-b border-line bg-accent-soft px-4.5 py-5 sm:px-9"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2
            id="providers-heading"
            className="font-mono text-xs font-semibold tracking-wide text-text uppercase"
          >
            PROVIDER_CONFIG // BYOK, local models &amp; GHES
          </h2>
          <p className="mt-1 text-xs text-text-secondary">
            Switch providers in the Console or pass flags in CI. Local Ollama/vLLM opt-in via{" "}
            <code className="font-mono text-accent-text">STRIVON_ALLOW_LOCAL_MODELS=true</code>.
          </p>
        </div>
        <ul
          className="flex flex-wrap items-center gap-2 font-mono text-xs"
          aria-label="Supported model providers"
        >
          {PROVIDERS.map((name) => (
            <li key={name} className="border border-line bg-surface px-2.5 py-1 text-text">
              {name}
            </li>
          ))}
          <li className="border border-dashed border-line bg-surface px-2.5 py-1 text-text-tertiary">
            +11 more &amp; custom HTTPS
          </li>
        </ul>
      </div>
    </section>
  );
}

import "@fontsource/bodoni-moda/latin-500.css";
import "@fontsource/bodoni-moda/latin-500-italic.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "./styles.css";
import "./consent.css";
import { guardNetwork } from "../ext/consent";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { ConsentGate } from "./consent";
import { TermsGate } from "./terms";
import { getSettings } from "../ext/platform";
import { agreeWithSetting, startLanguage } from "./i18n";
import { markFrame } from "./frame";

markFrame();

// The language (1.0.7) is settled before the first screen is drawn; in English nothing is installed.
startLanguage();
void getSettings().then((s) => agreeWithSetting(s.language)).catch(() => {});

// Firefox popup: the same wallet as Chrome, behind the data consent screen.
guardNetwork();
createRoot(document.getElementById("root")!).render(
  <ConsentGate>
    <TermsGate>
      <App />
    </TermsGate>
  </ConsentGate>,
);

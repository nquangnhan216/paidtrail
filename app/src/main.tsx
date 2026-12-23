import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/600.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { Router } from "./router.tsx";

createRoot(document.getElementById("root")!).render(<Router />);

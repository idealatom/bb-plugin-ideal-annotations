import { useEffect, useRef } from "react";
import {
  experimental_useAppPanel as useAppPanel,
  experimental_usePanelTabs as usePanelTabs,
  useBbNavigate,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { registerSurface, type Surface } from "@/lib/app-host";

/** Draws nothing: marks where in the page its composer is; see `surfaceOf`. */
export function ComposerSurface() {
  const marker = useRef<HTMLSpanElement>(null);
  const composer = useComposer();
  const panel = useAppPanel();
  const tabs = usePanelTabs();
  const navigate = useBbNavigate();
  const surface = useRef<Surface>(null);

  useEffect(() => {
    surface.current = { marker: marker.current!, composer, panel, tabs, navigate };
    return registerSurface(surface.current);
  }, [composer, panel, tabs, navigate]);

  return <span ref={marker} hidden />;
}

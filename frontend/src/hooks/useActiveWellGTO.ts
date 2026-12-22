import { useEffect, useState } from "react";
import api from "../api";
import { readAnalyticsValues } from "../components/Analytics/analyticsData";

export default function useActiveWellGTO(payload = {}) {
  const [activeWell, setActiveWell] = useState(null);
  const [state, setState] = useState({
    loading: true,
    error: "",
    configurationStatus: "GTO_CONFIGURATION_REQUIRED",
  });
  const values: any = readAnalyticsValues(payload);
  const depth = values.bitDepth ?? values.wellDepth;

  useEffect(() => {
    const update = (event) => setActiveWell(event.detail || null);
    window.addEventListener("active_well_changed", update);
    api
      .get("/wells/active")
      .then(({ data }) => setActiveWell(data || null))
      .catch(() => setActiveWell(null));
    return () => window.removeEventListener("active_well_changed", update);
  }, []);

  useEffect(() => {
    if (!activeWell?.id || !Number.isFinite(depth)) {
      setState({
        loading: false,
        error: "",
        configurationStatus: activeWell
          ? "SECTION_CONFIGURATION_REQUIRED"
          : "GTO_CONFIGURATION_REQUIRED",
      });
      return;
    }
    let current = true;
    setState((previous) => ({ ...previous, loading: true }));
    api
      .get("/wells/" + activeWell.id + "/gto-context", { params: { depth } })
      .then(
        ({ data }) =>
          current && setState({ ...data, loading: false, error: "" }),
      )
      .catch(
        () =>
          current &&
          setState({
            loading: false,
            error: "GTO reference data unavailable",
            configurationStatus: "GTO_CONFIGURATION_REQUIRED",
          }),
      );
    return () => {
      current = false;
    };
  }, [activeWell?.id, depth]);
  return { activeWell, ...state };
}

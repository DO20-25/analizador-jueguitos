import { useEffect, useRef, useState } from "react";
import QRCode from "react-native-qrcode-svg";
import {
  Platform,
  Pressable,
  Share,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { GLView } from "expo-gl";
import * as Device from "expo-device";
import { StatusBar } from "expo-status-bar";
import type { Session } from "@supabase/supabase-js";

import {
  compareRequirements,
  getVerdict,
  type DeviceCapabilities,
  type RequirementComparison,
  type RequirementStatus,
  type Verdict,
  type VerdictLevel,
} from "./src/analyzer";
import type { GameRecord, GameRequest } from "./src/database.types";
import { supabase, supabaseConfigured } from "./src/supabase";

const browserDeviceMemory =
  Platform.OS === "web" &&
  typeof navigator !== "undefined" &&
  "deviceMemory" in navigator
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null
    : null;

async function getWindowsVersion(): Promise<string | null> {
  if (
    Platform.OS !== "web" ||
    typeof navigator === "undefined"
  ) {
    return null;
  }

  const userAgentData = (
    navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues: (
          hints: string[]
        ) => Promise<{ platformVersion?: string }>;
      };
    }
  ).userAgentData;

  if (!userAgentData) {
    return null;
  }

  try {
    const information = await userAgentData.getHighEntropyValues([
      "platformVersion",
    ]);

    const version = information.platformVersion;

    if (!version) {
      return null;
    }

    const majorVersion = Number(version.split(".")[0]);

    if (!Number.isFinite(majorVersion)) {
      return null;
    }

    return majorVersion >= 13 ? "11" : "10";
  } catch {
    return null;
  }
}

const initialDevice: DeviceCapabilities = {
  osName:
    Device.osName ??
    (Platform.OS === "ios"
      ? "iOS"
      : Platform.OS === "android"
        ? "Android"
        : "No disponible"),
  osVersion: Device.osVersion ?? "No disponible",
  platformApiLevel:
    Platform.OS === "android" ? Device.platformApiLevel : null,
  totalRamGb:
    Device.totalMemory != null
      ? Device.totalMemory / 1024 ** 3
       : browserDeviceMemory,
  graphicsName: null,
  modelName: Device.modelName ?? "No disponible",
  processorName: "No disponible mediante Expo Go",
  supportedAbis: Device.supportedCpuArchitectures ?? [],
};

function statusLabel(status: RequirementStatus): string {
  switch (status) {
    case "meets":
      return "✓ Cumple";
    case "does-not-meet":
      return "✗ No cumple";
    case "not-specified":
      return "— El juego no lo indica";
    default:
      return "— Sin datos comparables";
  }
}

function formatPercentage(value: number): string {
  return Math.abs(value).toFixed(1);
}

function RequirementField({
  label,
  value,
  onChangeText,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  keyboardType?: "default" | "decimal-pad" | "url";
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={keyboardType === "url" ? "none" : "sentences"}
        keyboardType={keyboardType ?? "default"}
        onChangeText={onChangeText}
        placeholder={label}
        placeholderTextColor="#78869a"
        style={styles.input}
        value={value}
      />
    </View>
  );
}

function ComparisonRow({ item }: { item: RequirementComparison }) {
  return (
    <View style={styles.comparisonRow}>
      <View style={styles.comparisonColumn}>
        <Text style={styles.rowLabel}>{item.name}</Text>
        <Text style={styles.rowValue}>{item.recommended}</Text>
      </View>
      <View style={styles.comparisonColumn}>
        <Text style={styles.rowLabel}>Tu equipo</Text>
        <Text style={styles.rowValue}>{item.device}</Text>
      </View>
      <Text
        accessibilityLabel={statusLabel(item.status)}
        style={[
          styles.status,
          item.status === "meets" && styles.statusGood,
          item.status === "does-not-meet" && styles.statusBad,
        ]}
      >
        {item.status === "meets"
          ? "✓"
          : item.status === "does-not-meet"
            ? "✗"
            : "—"}
      </Text>
    </View>
  );
}

function DeviceRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.deviceRow}>
      <Text style={styles.deviceLabel}>{label}</Text>
      <Text style={styles.deviceValue}>{value}</Text>
    </View>
  );
}

// URL pública de la app. En la web usa el dominio desde el que se abrió la página
// (así el QR siempre apunta al sitio real). En la app nativa usa EXPO_PUBLIC_SITE_URL.
const SITE_URL: string =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  window.location?.origin
    ? window.location.origin
    : process.env.EXPO_PUBLIC_SITE_URL?.trim() ?? "";

const VERDICT_THEME: Record<
  VerdictLevel,
  { background: string; accent: string; icon: string }
> = {
  yes: { background: "#e7f7ee", accent: "#168447", icon: "✓" },
  maybe: { background: "#fff4dc", accent: "#c27a00", icon: "!" },
  no: { background: "#fdeaea", accent: "#c83232", icon: "✗" },
  unknown: { background: "#eef1f6", accent: "#64748b", icon: "?" },
};

function VerdictCard({
  gameName,
  verdict,
}: {
  gameName: string;
  verdict: Verdict;
}) {
  const theme = VERDICT_THEME[verdict.level];
  return (
    <View
      accessibilityRole="summary"
      style={[
        styles.verdictCard,
        { backgroundColor: theme.background, borderColor: theme.accent },
      ]}
    >
      <Text style={styles.verdictGame}>{gameName}</Text>
      <View style={[styles.verdictBadge, { backgroundColor: theme.accent }]}>
        <Text style={styles.verdictIcon}>{theme.icon}</Text>
      </View>
      <Text style={[styles.verdictTitle, { color: theme.accent }]}>
        {verdict.title}
      </Text>
      <Text style={styles.verdictMessage}>{verdict.message}</Text>
      <View style={styles.verdictStats}>
        <View style={styles.verdictStat}>
          <Text style={[styles.verdictStatNumber, { color: "#168447" }]}>
            {verdict.passed}
          </Text>
          <Text style={styles.verdictStatLabel}>Cumplen</Text>
        </View>
        <View style={styles.verdictStat}>
          <Text style={[styles.verdictStatNumber, { color: "#c83232" }]}>
            {verdict.failed}
          </Text>
          <Text style={styles.verdictStatLabel}>No cumplen</Text>
        </View>
        <View style={styles.verdictStat}>
          <Text style={[styles.verdictStatNumber, { color: "#64748b" }]}>
            {verdict.unverified}
          </Text>
          <Text style={styles.verdictStatLabel}>Sin verificar</Text>
        </View>
      </View>
    </View>
  );
}

function ShareCard() {
  const [copied, setCopied] = useState(false);

  if (!SITE_URL) {
    return null;
  }

  async function shareLink() {
    try {
      if (Platform.OS === "web") {
        const webNavigator = navigator as Navigator & {
          share?: (data: { title?: string; url: string }) => Promise<void>;
        };
        if (webNavigator.share) {
          await webNavigator.share({
            title: "Analizador de equipo",
            url: SITE_URL,
          });
          return;
        }
        await navigator.clipboard.writeText(SITE_URL);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        return;
      }
      await Share.share({ message: SITE_URL });
    } catch {
      // El usuario canceló o el navegador no permitió compartir.
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>Comparte la app</Text>
      <Text style={styles.helper}>
        Escanea el código con la cámara del teléfono o envía el enlace a un amigo.
      </Text>
      <View style={styles.qrBox}>
        <QRCode value={SITE_URL} size={170} />
      </View>
      <Text selectable style={styles.shareUrl}>
        {SITE_URL}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={shareLink}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonText}>
          {copied ? "¡Enlace copiado!" : "Compartir enlace"}
        </Text>
      </Pressable>
    </View>
  );
}

function TabBar({
  tab,
  onChange,
}: {
  tab: "analizar" | "cuenta";
  onChange: (tab: "analizar" | "cuenta") => void;
}) {
  const items: { id: "analizar" | "cuenta"; label: string }[] = [
    { id: "analizar", label: "Analizar" },
    { id: "cuenta", label: "Cuenta" },
  ];
  return (
    <View accessibilityRole="tablist" style={styles.tabBar}>
      {items.map((item) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === item.id }}
          key={item.id}
          onPress={() => onChange(item.id)}
          style={[styles.tab, tab === item.id && styles.tabActive]}
        >
          <Text style={[styles.tabText, tab === item.id && styles.tabTextActive]}>
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function App() {
  const platform =
    Platform.OS === "ios"
      ? "ios"
      : Platform.OS === "android"
        ? "android"
        : null;
  console.log("Plataforma detectada:", Platform.OS);
  console.log("Sistema operativo:", Device.osName);
  console.log("Modelo del dispositivo:", Device.modelName);
  console.log("Memoria RAM:", Device.totalMemory);
  const [gameName, setGameName] = useState("");
  const [minimumOs, setMinimumOs] = useState("");
  const [recommendedRam, setRecommendedRam] = useState("");
  const [minimumOpenGles, setMinimumOpenGles] = useState("");
  const [processorRequirement, setProcessorRequirement] = useState("");
  const [graphicsRequirement, setGraphicsRequirement] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  // Estados independientes para solicitar videojuegos
  const [requestGameName, setRequestGameName] = useState("");
  const [requestMinimumOs, setRequestMinimumOs] = useState("");
  const [requestRecommendedRam, setRequestRecommendedRam] = useState("");
  const [requestMinimumOpenGles, setRequestMinimumOpenGles] = useState("");
  const [requestProcessorRequirement, setRequestProcessorRequirement] = useState("");
  const [requestGraphicsRequirement, setRequestGraphicsRequirement] = useState("");
  const [requestSourceUrl, setRequestSourceUrl] = useState("");
  const [device, setDevice] = useState(initialDevice);
  useEffect(() => {
  async function updateWindowsVersion() {
    const windowsVersion = await getWindowsVersion();

    if (windowsVersion) {
      setDevice((current) => ({
        ...current,
        osName: "Windows",
        osVersion: windowsVersion,
      }));
    }
  }

  updateWindowsVersion();
}, []);
  const [errorMessage, setErrorMessage] = useState("");
  const [analysis, setAnalysis] = useState<{
    gameName: string;
    sourceUrl: string;
    comparisons: RequirementComparison[];
  } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  // Estados para Google Authenticator (MFA)
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaUri, setMfaUri] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaMessage, setMfaMessage] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  // Estados para verificar MFA durante el inicio de sesión
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCheckLoading, setMfaCheckLoading] = useState(false);
  const [mfaLoginCode, setMfaLoginCode] = useState("");
  const [mfaLoginMessage, setMfaLoginMessage] = useState("");
  const [catalog, setCatalog] = useState<GameRecord[]>([]);
  const [catalogMessage, setCatalogMessage] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const [webPlatform, setWebPlatform] = useState<"android" | "ios">("android");
  const [tab, setTab] = useState<"analizar" | "cuenta">("analizar");
  const [catalogQuery, setCatalogQuery] = useState("");
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [requests, setRequests] = useState<GameRequest[]>([]);
  const [adminMessage, setAdminMessage] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [requestLoading, setRequestLoading] = useState(false);
  const [adminRefresh, setAdminRefresh] = useState(0);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthMessage("");
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) {
          return;
        }
        if (error) {
          setAuthMessage(`No se pudo restaurar la sesión: ${error.message}`);
          return;
        }
        setSession(data.session);
      })
      .catch((error: unknown) => {
        if (active) {
          setAuthMessage(
            `No se pudo restaurar la sesión: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !session) {
      setMfaRequired(false);
      setMfaEnabled(false);
      setMfaFactorId(null);
      setMfaCheckLoading(false);
      return;
    }

    let active = true;

    async function checkMfa() {
      setMfaCheckLoading(true);
      setMfaLoginMessage("");

      try {
        const { data: assurance, error: assuranceError } =
          await supabase!.auth.mfa.getAuthenticatorAssuranceLevel();

        if (assuranceError) {
          throw assuranceError;
        }

        const { data: factors, error: factorsError } =
          await supabase!.auth.mfa.listFactors();

        if (factorsError) {
          throw factorsError;
        }

        if (!active) {
          return;
        }

        const verifiedFactor = factors.totp.find(
          (factor) => factor.status === "verified",
        );
        console.log("Factor MFA verificado:", verifiedFactor);
        setMfaEnabled(Boolean(verifiedFactor));
        setMfaFactorId(verifiedFactor?.id ?? null);

        const requiresSecondFactor =
          assurance.currentLevel === "aal1" &&
          assurance.nextLevel === "aal2" &&
          Boolean(verifiedFactor);

        setMfaRequired(requiresSecondFactor);
      } catch (error: unknown) {
        if (active) {
          setMfaRequired(true);
          setMfaLoginMessage(
            error instanceof Error
              ? error.message
              : "No se pudo comprobar la autenticación.",
          );
        }
      } finally {
        if (active) {
          setMfaCheckLoading(false);
        }
      }
    }

    void checkMfa();

    return () => {
      active = false;
    };
  }, [session]);

  useEffect(() => {
    if (!supabase) {
      setCatalogLoading(false);
      return;
    }

    // En móviles usamos la plataforma detectada.
    // En navegadores usamos la plataforma seleccionada.
    const selectedPlatform = platform ?? webPlatform;

    let active = true;
    setCatalogLoading(true);
    setCatalogMessage("");

    void (async () => {
      try {
        const { data, error } = await supabase
          .from("game_catalog")
          .select("*")
          .eq("platform", selectedPlatform)
          .order("game_name")
          .limit(50);
        if (!active) {
          return;
        }
        if (error) {
          setCatalogMessage(`No se pudo cargar el catálogo: ${error.message}`);
          setCatalog([]);
          return;
        }
        setCatalog(data);
      } catch (error: unknown) {
        if (active) {
          setCatalogMessage(
            `No se pudo cargar el catálogo: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      } finally {
        if (active) {
          setCatalogLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [platform, webPlatform, catalogRefresh]);

  useEffect(() => {
    if (!supabase || !session) {
      setIsAdmin(false);
      setRequests([]);
      setAdminMessage("");
      return;
    }

    let active = true;
    const client = supabase;
    const userId = session.user.id;
    async function loadAdminQueue() {
      setAdminMessage("");
      const { data: adminRecord, error: adminError } = await client
        .from("admin_users")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();

      if (!active) {
        return;
      }
      if (adminError) {
        setIsAdmin(false);
        setAdminMessage(`No se pudo verificar el acceso: ${adminError.message}`);
        return;
      }

      const administrator = adminRecord !== null;
      setIsAdmin(administrator);
      if (!administrator) {
        setRequests([]);
        return;
      }

      const { data, error } = await client
        .from("game_requests")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: true });

      if (!active) {
        return;
      }
      if (error) {
        setAdminMessage(`No se pudieron cargar las solicitudes: ${error.message}`);
        setRequests([]);
        return;
      }
      setRequests(data);
    }

    loadAdminQueue().catch((error: unknown) => {
      if (active) {
        setAdminMessage(
          `No se pudo cargar la bandeja: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    });

    return () => {
      active = false;
    };
  }, [session, adminRefresh]);

  const detectedRam = device.totalRamGb
    ? `${device.totalRamGb.toFixed(1)} GB`
    : "No disponible";
  const detectedAbi = device.supportedAbis.slice(0, 3).join(", ") || "No disponible";

  const comparisons = analysis?.comparisons ?? [];

  function analyze() {
    const ram = recommendedRam.trim().replace(",", ".");
    const parsedRam = ram ? Number(ram) : undefined;
    const versionPattern = /^\d+(?:\.\d+)*$/;

    if (!gameName.trim()) {
      setErrorMessage("Selecciona un videojuego del catálogo.");
      setAnalysis(null);
      return;
    }

    if (minimumOs.trim() && !versionPattern.test(minimumOs.trim())) {
      setErrorMessage("El formato del sistema debe ser numérico, por ejemplo 10.0.");
      setAnalysis(null);
      return;
    }

    if (ram && (!Number.isFinite(parsedRam) || (parsedRam ?? 0) <= 0)) {
      setErrorMessage("La RAM debe ser un número mayor que cero.");
      setAnalysis(null);
      return;
    }

    if (
      minimumOpenGles.trim() &&
      !versionPattern.test(minimumOpenGles.trim())
    ) {
      setErrorMessage("El formato de OpenGL ES debe ser numérico, por ejemplo 3.2.");
      setAnalysis(null);
      return;
    }

    const requirements = {
      gameName: gameName.trim(),
      minimumOsVersion: minimumOs.trim() || undefined,
      recommendedRamGb: parsedRam,
      minimumOpenGlesVersion: minimumOpenGles.trim() || undefined,
      processorRequirement: processorRequirement.trim() || undefined,
      graphicsRequirement: graphicsRequirement.trim() || undefined,
      sourceUrl: sourceUrl.trim() || undefined,
    };

    const comparisons = compareRequirements(requirements, device);

    if (comparisons.length === 0) {
      setErrorMessage("Este videojuego todavía no tiene requisitos registrados.");
      setAnalysis(null);
      return;
    }

    setErrorMessage("");

    setAnalysis({
      gameName: requirements.gameName,
      sourceUrl: requirements.sourceUrl ?? "",
      comparisons,
    });
  }

  async function handleAuthentication() {
    if (!supabase) {
      setAuthMessage("Configura las variables de Supabase para habilitar las cuentas.");
      return;
    }
    if (!email.trim() || !password) {
      setAuthMessage("Escribe tu correo y contraseña.");
      return;
    }

    setAuthLoading(true);
    setAuthMessage("");
    try {
      const result =
        authMode === "signup"
          ? await supabase.auth.signUp({
              email: email.trim(),
              password,
            })
          : await supabase.auth.signInWithPassword({
              email: email.trim(),
              password,
            });

      if (result.error) {
        setAuthMessage(`No se pudo iniciar sesión: ${result.error.message}`);
      } else if (authMode === "signup" && !result.data.session) {
        setAuthMessage("Cuenta creada. Revisa tu correo para confirmar el registro.");
      } else {
        setSession(result.data.session);
        setAuthMessage(
          authMode === "signup" ? "Cuenta creada correctamente." : "Sesión iniciada.",
        );
        setPassword("");
      }
    } catch (error: unknown) {
      setAuthMessage(
        `No se pudo completar la autenticación: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!supabase) {
      setAuthMessage("Supabase no está configurado.");
      return;
    }

    setAuthLoading(true);
    setAuthMessage("");

    try {
      const redirectTo =
        Platform.OS === "web"
          ? window.location.origin
          : Linking.createURL("google-auth");

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: Platform.OS !== "web",
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (error) {
        throw error;
      }

      if (!data.url) {
        throw new Error("No se recibió la dirección de autenticación.");
      }

      if (Platform.OS !== "web") {
        const result = await WebBrowser.openAuthSessionAsync(
          data.url,
          redirectTo,
        );

        if (result.type === "success") {
          const callbackUrl = new URL(result.url);
          const code = callbackUrl.searchParams.get("code");

          if (!code) {
            throw new Error("No se recibió el código de autenticación.");
          }

          const { data: sessionData, error: sessionError } =
            await supabase.auth.exchangeCodeForSession(code);

          if (sessionError) {
            throw sessionError;
          }

          setSession(sessionData.session);
          setAuthMessage("Sesión iniciada con Google.");
        }
      }
    } catch (error: unknown) {
      setAuthMessage(
        `No se pudo iniciar sesión con Google: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleStartMfaEnrollment() {
    if (!supabase) {
      return;
    }

    setMfaLoading(true);
    setMfaMessage("");

    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Google Authenticator",
      });

      if (error) {
        throw error;
      }

      setMfaFactorId(data.id);
      setMfaSecret(data.totp.secret);
      setMfaUri(data.totp.uri);
      setMfaCode("");
      setMfaMessage("Escanea el código QR con Google Authenticator.");
    } catch (error: unknown) {
      setMfaMessage(
        error instanceof Error
          ? error.message
          : "No se pudo iniciar la configuración.",
      );
    } finally {
      setMfaLoading(false);
    }
  }

  async function handleVerifyMfaEnrollment() {
    if (!supabase || !mfaFactorId) {
      return;
    }

    if (!/^\d{6}$/.test(mfaCode.trim())) {
      setMfaMessage("Introduce un código válido de 6 dígitos.");
      return;
    }

    setMfaLoading(true);
    setMfaMessage("");

    try {
      const { data: challengeData, error: challengeError } =
        await supabase.auth.mfa.challenge({
          factorId: mfaFactorId,
        });

      if (challengeError) {
        throw challengeError;
      }

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challengeData.id,
        code: mfaCode.trim(),
      });

      if (verifyError) {
        throw verifyError;
      }

      setMfaEnabled(true);
      setMfaSecret("");
      setMfaUri("");
      setMfaCode("");
      setMfaMessage("¡Google Authenticator se ha activado correctamente!");
    } catch (error: unknown) {
      setMfaMessage(
        error instanceof Error
          ? error.message
          : "No se pudo verificar el código.",
      );
    } finally {
      setMfaLoading(false);
    }
  }

  async function handleVerifyMfaLogin() {
    if (!supabase || !mfaFactorId) {
      setMfaLoginMessage("No se encontró un autenticador registrado.");
      return;
    }

    if (!/^\d{6}$/.test(mfaLoginCode.trim())) {
      setMfaLoginMessage("Introduce un código válido de 6 dígitos.");
      return;
    }

    setMfaCheckLoading(true);
    setMfaLoginMessage("");

    try {
      const { data: challengeData, error: challengeError } =
        await supabase.auth.mfa.challenge({
          factorId: mfaFactorId,
        });

      if (challengeError) {
        throw challengeError;
      }

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challengeData.id,
        code: mfaLoginCode.trim(),
      });

      if (verifyError) {
        throw verifyError;
      }

      setMfaLoginCode("");
      setMfaLoginMessage("Verificación correcta.");
      setMfaRequired(false);
    } catch (error: unknown) {
      setMfaLoginMessage(
        error instanceof Error
          ? error.message
          : "No se pudo verificar el código.",
      );
    } finally {
      setMfaCheckLoading(false);
    }
  }

  async function handleSignOut() {
    if (!supabase) {
      return;
    }
    setAuthLoading(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        setAuthMessage(`No se pudo cerrar la sesión: ${error.message}`);
        return;
      }
      setSession(null);
      setAuthMessage("Sesión cerrada.");
    } catch (error: unknown) {
      setAuthMessage(
        `No se pudo cerrar la sesión: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setAuthLoading(false);
    }
  }

  function selectCatalogGame(game: GameRecord) {
    const requirements = {
      gameName: game.game_name,
      minimumOsVersion: game.minimum_os_version ?? undefined,
      minimumRamGb: game.minimum_ram_gb ?? undefined,
      recommendedRamGb: game.recommended_ram_gb ?? undefined,
      minimumOpenGlesVersion: game.minimum_opengles_version ?? undefined,
      processorRequirement: game.processor_requirement ?? undefined,
      graphicsRequirement: game.graphics_requirement ?? undefined,
      sourceUrl: game.source_url ?? undefined,
    };

    setGameName(game.game_name);
    setMinimumOs(game.minimum_os_version ?? "");
    setRecommendedRam(
      game.recommended_ram_gb != null
        ? String(game.recommended_ram_gb)
        : "",
    );
    setMinimumOpenGles(game.minimum_opengles_version ?? "");
    setProcessorRequirement(game.processor_requirement ?? "");
    setGraphicsRequirement(game.graphics_requirement ?? "");
    setSourceUrl(game.source_url ?? "");

    setErrorMessage("");
    setRequestMessage("");

    setAnalysis({
      gameName: game.game_name,
      sourceUrl: game.source_url ?? "",
      comparisons: compareRequirements(requirements, device),
    });
  }

  async function submitGameRequest() {
    if (!supabase || !session) {
      setRequestMessage("Inicia sesión para enviar una solicitud de revisión.");
      return;
    }

    const selectedPlatform = platform ?? webPlatform;

    const normalizedRam = requestRecommendedRam.trim().replace(",", ".");
    const parsedRam = normalizedRam ? Number(normalizedRam) : null;
    const versionPattern = /^\d+(?:\.\d+)*$/;

    if (!requestGameName.trim()) {
      setRequestMessage("Escribe el nombre del juego antes de enviar la solicitud.");
      return;
    }

    if (
      normalizedRam &&
      (!Number.isFinite(parsedRam) || (parsedRam ?? 0) <= 0)
    ) {
      setRequestMessage("La RAM debe ser un número mayor que cero.");
      return;
    }

    if (
      (requestMinimumOs.trim() &&
        !versionPattern.test(requestMinimumOs.trim())) ||
      (requestMinimumOpenGles.trim() &&
        !versionPattern.test(requestMinimumOpenGles.trim()))
    ) {
      setRequestMessage("Revisa el formato numérico de las versiones.");
      return;
    }

    if (
      !requestMinimumOs.trim() &&
      !normalizedRam &&
      !requestMinimumOpenGles.trim() &&
      !requestProcessorRequirement.trim() &&
      !requestGraphicsRequirement.trim()
    ) {
      setRequestMessage("Incluye al menos un requisito para enviar la solicitud.");
      return;
    }

    setRequestLoading(true);
    setRequestMessage("");

    try {
      const { error } = await supabase.from("game_requests").insert({
        user_id: session.user.id,
        game_name: requestGameName.trim(),
        platform: selectedPlatform,
        minimum_os_version: requestMinimumOs.trim() || null,
        recommended_ram_gb: parsedRam,
        minimum_opengles_version: requestMinimumOpenGles.trim() || null,
        processor_requirement: requestProcessorRequirement.trim() || null,
        graphics_requirement: requestGraphicsRequirement.trim() || null,
        source_url: requestSourceUrl.trim() || null,
      });

      if (error) {
        setRequestMessage(`No se pudo enviar la solicitud: ${error.message}`);
      } else {
        setRequestMessage(
          "Solicitud enviada. Un administrador revisará los requisitos.",
        );

        setRequestGameName("");
        setRequestMinimumOs("");
        setRequestRecommendedRam("");
        setRequestMinimumOpenGles("");
        setRequestProcessorRequirement("");
        setRequestGraphicsRequirement("");
        setRequestSourceUrl("");
      }
    } catch (error: unknown) {
      setRequestMessage(
        `No se pudo enviar la solicitud: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setRequestLoading(false);
    }
  }

  async function reviewGameRequest(request: GameRequest, approve: boolean) {
    if (!supabase) {
      return;
    }
    setAdminMessage("");
    try {
      const { error } = approve
        ? await supabase.rpc("approve_game_request", {
            p_request_id: request.id,
          })
        : await supabase.rpc("reject_game_request", {
            p_request_id: request.id,
          });
      if (error) {
        setAdminMessage(`No se pudo revisar la solicitud: ${error.message}`);
        return;
      }
      setAdminRefresh((current) => current + 1);
      if (approve) {
        setCatalogRefresh((current) => current + 1);
      }
    } catch (error: unknown) {
      setAdminMessage(
        `No se pudo revisar la solicitud: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  function onGlContextCreate(gl: {
    VERSION: number;
    RENDERER: number;
    getParameter: (parameter: number) => unknown;
    endFrameEXP: () => void;
  }) {
    try {
      const versionValue = gl.getParameter(gl.VERSION);
      const rendererValue = gl.getParameter(gl.RENDERER);

      const version =
        typeof versionValue === "string" ? versionValue : "";

      // Detectar OpenGL ES en Android e iOS.
      const openGlesVersion =
        Platform.OS !== "web"
          ? version.match(/OpenGL ES(?:-[A-Z]+)?\s+([\d.]+)/i)?.[1] ?? null
          : null;

      // Detectar WebGL en navegadores.
      const webGlVersion =
        Platform.OS === "web"
          ? version.match(/WebGL\s+([\d.]+)/i)?.[1] ?? null
          : null;

      const graphicsName =
        typeof rendererValue === "string" &&
        rendererValue.trim() &&
        rendererValue.toLowerCase() !== "null"
          ? rendererValue.trim()
          : null;

      setDevice((current) => ({
        ...current,
        openGlesVersion,
        webGlVersion,
        graphicsName,
      }));
    } catch (error) {
      console.warn("No se pudo detectar la información gráfica:", error);
    } finally {
      gl.endFrameEXP();
    }
  }

  const ramComparison = comparisons.find(
    (item) => item.name === "RAM recomendada",
  );
  const verdict = analysis ? getVerdict(analysis.comparisons) : null;
  const filteredCatalog = catalog.filter((game) =>
    game.game_name.toLowerCase().includes(catalogQuery.trim().toLowerCase()),
  );

  if (session && (mfaCheckLoading || mfaRequired)) {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <View style={[styles.content, { flex: 1, justifyContent: "center" }]}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              Verificación en dos pasos
            </Text>

            <Text style={styles.helper}>
              Tu cuenta tiene Google Authenticator activado. Introduce el código
              de seis dígitos para continuar.
            </Text>

            {mfaCheckLoading ? (
              <Text style={styles.helper}>
                Comprobando o verificando autenticación...
              </Text>
            ) : (
              <>
                <TextInput
                  accessibilityLabel="Código de Google Authenticator"
                  style={styles.input}
                  placeholder="Código de 6 dígitos"
                  placeholderTextColor="#78869a"
                  value={mfaLoginCode}
                  onChangeText={(value) =>
                    setMfaLoginCode(value.replace(/\D/g, "").slice(0, 6))
                  }
                  keyboardType="number-pad"
                  maxLength={6}
                />

                <Pressable
                  accessibilityRole="button"
                  disabled={mfaCheckLoading}
                  onPress={handleVerifyMfaLogin}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>Verificar código</Text>
                </Pressable>
              </>
            )}

            {mfaLoginMessage ? (
              <Text style={styles.error}>{mfaLoginMessage}</Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              disabled={authLoading || mfaCheckLoading}
              onPress={handleSignOut}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Cerrar sesión</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.title}>Analizador de equipo</Text>
          <Text style={styles.subtitle}>
            Descubre si tu teléfono puede correr un juego antes de descargarlo.
          </Text>
        </View>
        <TabBar tab={tab} onChange={setTab} />

        {tab === "analizar" ? (
          <>
            {verdict && analysis ? (
              <VerdictCard gameName={analysis.gameName} verdict={verdict} />
            ) : (
              <View style={styles.placeholderCard}>
                <Text style={styles.placeholderTitle}>
                  ¿Puede tu equipo correr el juego?
                </Text>
                <Text style={styles.helper}>
                  Elige un juego de la lista y te damos la respuesta al instante,
                  sin descargar nada.
                </Text>
              </View>
            )}
            {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Elige un juego</Text>
          <Text style={styles.helper}>
            Consulta requisitos revisados para{" "}
            {platform === "ios"
              ? "iOS"
              : platform === "android"
                ? "Android"
                : "este dispositivo"}
            .
            Selecciona un juego para cargar sus datos en el análisis.
          </Text>
          {!platform && (
            <View style={styles.field}>
              <Text style={styles.helper}>
                Selecciona la plataforma para consultar los juegos:
              </Text>

              <View style={styles.buttonRow}>
                <TouchableOpacity
                  style={styles.button}
                  onPress={() => setWebPlatform("android")}
                >
                  <Text style={styles.buttonText}>Android</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.button}
                  onPress={() => setWebPlatform("ios")}
                >
                  <Text style={styles.buttonText}>iOS</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {supabaseConfigured && catalog.length > 0 ? (
            <TextInput
              accessibilityLabel="Buscar juego"
              autoCapitalize="none"
              onChangeText={setCatalogQuery}
              placeholder="Buscar juego..."
              placeholderTextColor="#78869a"
              style={styles.input}
              value={catalogQuery}
            />
          ) : null}

          {!supabaseConfigured ? (
            <Text style={styles.helper}>
              El catálogo en línea estará disponible después de configurar Supabase.
            </Text>
          ) : catalogLoading ? (
            <Text style={styles.helper}>Cargando catálogo...</Text>
          ) : catalogMessage ? (
            <Text style={styles.error}>{catalogMessage}</Text>
          ) : catalog.length === 0 ? (
            <Text style={styles.helper}>Aún no hay juegos publicados para esta plataforma.</Text>
          ) : (
            filteredCatalog.length === 0 ? (
              <Text style={styles.helper}>Ningún juego coincide con tu búsqueda.</Text>
            ) : filteredCatalog.map((game) => (
              <Pressable
                accessibilityRole="button"
                key={game.id}
                onPress={() => {
                  selectCatalogGame(game);
                  scrollRef.current?.scrollTo({ y: 0, animated: true });
                }}
                style={[
                  styles.catalogItem,
                  analysis?.gameName === game.game_name && styles.catalogItemSelected,
                ]}
              >
                <Text style={styles.catalogName}>{game.game_name}</Text>
                <Text style={styles.helper}>
                  {[
                    game.minimum_os_version
                      ? `SO ${game.minimum_os_version}+`
                      : null,
                    game.recommended_ram_gb != null
                      ? `${game.recommended_ram_gb} GB RAM`
                      : null,
                    game.minimum_opengles_version
                      ? `OpenGL ES ${game.minimum_opengles_version}+`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Requisitos parciales"}
                </Text>
              </Pressable>
            ))
          )}
        </View>
          </>
        ) : null}

        {tab === "cuenta" ? (
          <>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Cuenta y solicitudes</Text>
          {!supabaseConfigured ? (
            <Text style={styles.helper}>
              Puedes analizar manualmente sin cuenta. Para enviar solicitudes o administrar
              el catálogo, configura las credenciales de Supabase.
            </Text>
          ) : session ? (
            <>
              <Text style={styles.helper}>
                Sesión iniciada como {session.user.email ?? "usuario"}.
                {isAdmin ? " Cuenta administrativa." : ""}
              </Text>
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  Autenticación en dos pasos
                </Text>

                <Text style={styles.helper}>
                  Protege tu cuenta utilizando Google Authenticator.
                </Text>

                {mfaEnabled ? (
                  <Text style={styles.helper}>
                    Google Authenticator está activado correctamente.
                  </Text>
                ) : mfaUri ? (
                  <>
                    <Text style={styles.helper}>
                      1. Abre Google Authenticator en tu teléfono.
                    </Text>

                    <Text style={styles.helper}>
                      2. Escanea este código QR:
                    </Text>

                    <View
                      style={{ alignItems: "center", marginVertical: 16 }}
                    >
                      <QRCode value={mfaUri} size={190} />
                    </View>

                    <Text style={styles.helper}>
                      Si no puedes escanearlo, introduce esta clave manualmente:
                    </Text>

                    <Text selectable style={styles.helper}>
                      {mfaSecret}
                    </Text>

                    <Text style={styles.helper}>
                      3. Introduce el código de seis dígitos que aparece en tu teléfono:
                    </Text>

                    <TextInput
                      style={styles.input}
                      placeholder="Código de 6 dígitos"
                      value={mfaCode}
                      onChangeText={(value) =>
                        setMfaCode(value.replace(/\D/g, "").slice(0, 6))
                      }
                      keyboardType="number-pad"
                      maxLength={6}
                    />

                    <Pressable
                      style={styles.button}
                      onPress={handleVerifyMfaEnrollment}
                      disabled={mfaLoading}
                    >
                      <Text style={styles.buttonText}>
                        {mfaLoading ? "Verificando..." : "Verificar y activar"}
                      </Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    style={styles.button}
                    onPress={handleStartMfaEnrollment}
                    disabled={mfaLoading}
                  >
                    <Text style={styles.buttonText}>
                      {mfaLoading
                        ? "Preparando..."
                        : "Activar Google Authenticator"}
                    </Text>
                  </Pressable>
                )}

                {mfaMessage ? (
                  <Text style={styles.helper}>{mfaMessage}</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={authLoading}
                onPress={handleSignOut}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
              >
                <Text style={styles.secondaryButtonText}>
                  {authLoading ? "Procesando..." : "Cerrar sesión"}
                </Text>
              </Pressable>
              {authMessage ? <Text style={styles.helper}>{authMessage}</Text> : null}
            </>
          ) : (
            <>
              <Text style={styles.helper}>
                Iniciar sesión es opcional para consultar y analizar. Se requiere una cuenta
                para enviar solicitudes de revisión.
              </Text>
              <TextInput
                accessibilityLabel="Correo electrónico"
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                onChangeText={setEmail}
                placeholder="Correo electrónico"
                placeholderTextColor="#78869a"
                style={styles.input}
                value={email}
              />
              <TextInput
                accessibilityLabel="Contraseña"
                autoCapitalize="none"
                autoComplete={authMode === "signup" ? "new-password" : "password"}
                onChangeText={setPassword}
                placeholder="Contraseña"
                placeholderTextColor="#78869a"
                secureTextEntry
                style={styles.input}
                value={password}
              />
              <Pressable
                accessibilityRole="button"
                disabled={authLoading}
                onPress={handleAuthentication}
                style={({ pressed }) => [
                  styles.button,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.buttonText}>
                  {authLoading
                    ? "Procesando..."
                    : authMode === "signup"
                      ? "Crear cuenta"
                      : "Iniciar sesión"}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={authLoading}
                onPress={handleGoogleSignIn}
                style={styles.button}
              >
                <Text style={styles.buttonText}>
                  {authLoading ? "Conectando..." : "Continuar con Google"}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  setAuthMode((current) =>
                    current === "signin" ? "signup" : "signin",
                  )
                }
              >
                <Text style={styles.linkText}>
                  {authMode === "signin"
                    ? "¿No tienes cuenta? Regístrate"
                    : "¿Ya tienes cuenta? Inicia sesión"}
                </Text>
              </Pressable>
              {authMessage ? <Text style={styles.helper}>{authMessage}</Text> : null}
            </>
          )}
          {session && !isAdmin ? (
            <>
              <Text style={styles.helper}>
                Completa los requisitos del formulario y envía la solicitud desde el final
                de esa sección para que el equipo administrativo la revise.
              </Text>
            </>
          ) : null}
          {session && isAdmin ? (
            <View style={styles.adminQueue}>
              <Text style={styles.sectionTitle}>
                Solicitudes pendientes ({requests.length})
              </Text>
              {adminMessage ? <Text style={styles.error}>{adminMessage}</Text> : null}
              {requests.length === 0 && !adminMessage ? (
                <Text style={styles.helper}>No hay solicitudes pendientes.</Text>
              ) : null}
              {requests.map((request) => (
                <View key={request.id} style={styles.requestItem}>
                  <Text style={styles.catalogName}>
                    {request.game_name} · {request.platform.toUpperCase()}
                  </Text>
                  <Text style={styles.helper}>
                    {[
                      request.minimum_os_version
                        ? `SO ${request.minimum_os_version}+`
                        : null,
                      request.recommended_ram_gb != null
                        ? `${request.recommended_ram_gb} GB RAM`
                        : null,
                      request.minimum_opengles_version
                        ? `OpenGL ES ${request.minimum_opengles_version}+`
                        : null,
                      request.processor_requirement,
                      request.graphics_requirement,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Sin requisitos especificados"}
                  </Text>
                  {request.source_url ? (
                    <Text style={styles.helper}>Fuente: {request.source_url}</Text>
                  ) : null}
                  <View style={styles.reviewButtons}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => reviewGameRequest(request, true)}
                      style={styles.approveButton}
                    >
                      <Text style={styles.reviewButtonText}>Aprobar y publicar</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => reviewGameRequest(request, false)}
                      style={styles.rejectButton}
                    >
                      <Text style={styles.reviewButtonText}>Rechazar</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          {session && adminMessage && !isAdmin ? (
            <Text style={styles.error}>{adminMessage}</Text>
          ) : null}
        </View>

        {session && !isAdmin ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Solicitar un videojuego</Text>

            <Text style={styles.helper}>
              ¿No encuentras tu videojuego en el catálogo? Puedes solicitar que
              sea agregado.
            </Text>

            <RequirementField
              label="Nombre del juego"
              value={requestGameName}
              onChangeText={setRequestGameName}
            />

            <RequirementField
              label={`Versión mínima de ${device.osName}`}
              value={requestMinimumOs}
              onChangeText={setRequestMinimumOs}
            />

            <RequirementField
              label="RAM recomendada en GB"
              value={requestRecommendedRam}
              onChangeText={setRequestRecommendedRam}
              keyboardType="decimal-pad"
            />

            <RequirementField
              label="OpenGL ES mínimo (opcional)"
              value={requestMinimumOpenGles}
              onChangeText={setRequestMinimumOpenGles}
            />

            <RequirementField
              label="Procesador recomendado (opcional)"
              value={requestProcessorRequirement}
              onChangeText={setRequestProcessorRequirement}
            />

            <RequirementField
              label="Gráficos recomendados (opcional)"
              value={requestGraphicsRequirement}
              onChangeText={setRequestGraphicsRequirement}
            />

            <RequirementField
              label="Enlace de la fuente oficial (opcional)"
              value={requestSourceUrl}
              onChangeText={setRequestSourceUrl}
              keyboardType="url"
            />

            <Pressable
              accessibilityRole="button"
              disabled={requestLoading}
              onPress={submitGameRequest}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.secondaryButtonPressed,
              ]}
            >
              <Text style={styles.secondaryButtonText}>
                {requestLoading ? "Enviando..." : "Enviar solicitud"}
              </Text>
            </Pressable>

            {requestMessage ? (
              <Text style={styles.helper}>{requestMessage}</Text>
            ) : null}
          </View>
        ) : null}
          </>
        ) : null}

        {tab === "analizar" ? (
          <>
        {analysis ? (
          <View style={styles.resultCard}>
            <Text style={styles.sectionTitle}>Detalle por requisito</Text>
            <View style={styles.comparisonHeader}>
              <Text style={styles.headerColumn}>Recomendado</Text>
              <Text style={styles.headerColumn}>Tu equipo</Text>
              <Text style={styles.headerStatus}>Resultado</Text>
            </View>
            {analysis.sourceUrl ? (
              <Text style={styles.source}>Fuente declarada: {analysis.sourceUrl}</Text>
            ) : null}
            {analysis.comparisons.map((item) => (
              <ComparisonRow key={item.name} item={item} />
            ))}
            {ramComparison?.percentageDifference != null ? (
              <Text style={styles.ramDifference}>
                {ramComparison.percentageDifference === 0
                  ? "La RAM es igual a la recomendada."
                  : `${formatPercentage(ramComparison.percentageDifference)}% ${
                      ramComparison.percentageDifference > 0 ? "más" : "menos"
                    } RAM que la recomendada.`}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Equipo detectado</Text>
          <DeviceRow label={device.osName} value={device.osVersion} />
          {device.platformApiLevel != null ? (
            <DeviceRow label="API" value={String(device.platformApiLevel)} />
          ) : null}
          <DeviceRow
          label={Platform.OS === "web" ? "RAM estimada" : "RAM total"}
          value={detectedRam}
/>
          {Platform.OS === "web" ? (
            <DeviceRow
              label="WebGL"
              value={device.webGlVersion ?? "No disponible"}
            />
          ) : (
            <DeviceRow
              label="OpenGL ES"
              value={device.openGlesVersion ?? "Consultando..."}
            />
          )}
          <DeviceRow label="Modelo" value={device.modelName} />
          <DeviceRow label="Procesador" value={device.processorName} />
          <DeviceRow label="GPU" value={device.graphicsName ?? "Consultando..."} />
          <DeviceRow label="Arquitecturas" value={detectedAbi} />
        </View>
            <ShareCard />
          </>
        ) : null}

        <Text style={styles.disclaimer}>
          Los requisitos del catálogo dependen de la fuente declarada y pueden cambiar.
          El procesador no se puede verificar y los gráficos se comparan solo dentro
          de la misma familia (por ejemplo Adreno con Adreno), como estimación.
          El porcentaje compara únicamente la RAM y no predice el rendimiento.
        </Text>
        <GLView
          onContextCreate={onGlContextCreate}
          pointerEvents="none"
          style={styles.glProbe}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#f3f6fb",
  },
  content: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: Platform.OS === "android" ? 48 : Platform.OS === "web" ? 28 : 64,
    paddingBottom: 40,
    gap: 14,
  },
  title: {
    color: "#15233b",
    fontSize: 30,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  subtitle: {
    color: "#52627a",
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 4,
  },
  card: {
    backgroundColor: "#ffffff",
    borderColor: "#e6ecf5",
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 11,
    shadowColor: "#15233b",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  resultCard: {
    backgroundColor: "#e9f1ff",
    borderRadius: 18,
    padding: 16,
    gap: 13,
  },
  sectionTitle: {
    color: "#15233b",
    fontSize: 19,
    fontWeight: "700",
  },
  selectedGame: {
    fontSize: 16,
    fontWeight: "bold",
    marginTop: 12,
    marginBottom: 8,
    color: "#2563eb",
  },
  helper: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 19,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 10,
  },
  field: {
    gap: 5,
  },
  label: {
    color: "#40516b",
    fontSize: 13,
    fontWeight: "600",
  },
  input: {
    minHeight: 46,
    borderColor: "#d7dfeb",
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#15233b",
    backgroundColor: "#ffffff",
    fontSize: 15,
  },
  button: {
    alignItems: "center",
    borderRadius: 12,
    backgroundColor: "#315ee8",
    paddingVertical: 14,
  },
  buttonPressed: {
    backgroundColor: "#244ac3",
  },
  secondaryButton: {
    alignItems: "center",
    borderRadius: 12,
    borderColor: "#315ee8",
    borderWidth: 1,
    paddingVertical: 12,
  },
  secondaryButtonPressed: {
    backgroundColor: "#edf2ff",
  },
  secondaryButtonText: {
    color: "#315ee8",
    fontSize: 15,
    fontWeight: "700",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  linkText: {
    color: "#315ee8",
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
  },
  catalogItem: {
    borderTopColor: "#edf0f5",
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingTop: 10,
  },
  catalogName: {
    color: "#15233b",
    fontSize: 15,
    fontWeight: "700",
  },
  adminQueue: {
    gap: 11,
    marginTop: 4,
  },
  requestItem: {
    borderTopColor: "#edf0f5",
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
    paddingTop: 12,
  },
  reviewButtons: {
    flexDirection: "row",
    gap: 8,
  },
  approveButton: {
    flex: 1,
    alignItems: "center",
    borderRadius: 10,
    backgroundColor: "#168447",
    paddingVertical: 11,
  },
  rejectButton: {
    flex: 1,
    alignItems: "center",
    borderRadius: 10,
    backgroundColor: "#b42318",
    paddingVertical: 11,
  },
  reviewButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  error: {
    color: "#b42318",
    fontSize: 14,
  },
  comparisonHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerColumn: {
    flex: 1,
    color: "#43516a",
    fontSize: 12,
    fontWeight: "700",
  },
  headerStatus: {
    width: 55,
    color: "#43516a",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
  },
  comparisonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderTopColor: "#d3def2",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  comparisonColumn: {
    flex: 1,
    gap: 3,
  },
  rowLabel: {
    color: "#64748b",
    fontSize: 12,
  },
  rowValue: {
    color: "#15233b",
    fontSize: 14,
    fontWeight: "600",
  },
  status: {
    width: 55,
    color: "#65748a",
    fontSize: 23,
    fontWeight: "800",
    textAlign: "center",
  },
  statusGood: {
    color: "#168447",
  },
  statusBad: {
    color: "#c83232",
  },
  source: {
    color: "#52627a",
    fontSize: 12,
    lineHeight: 17,
  },
  ramDifference: {
    color: "#15233b",
    fontSize: 14,
    fontWeight: "700",
  },
  deviceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    borderTopColor: "#edf0f5",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9,
  },
  deviceLabel: {
    color: "#40516b",
    fontSize: 14,
    fontWeight: "600",
  },
  deviceValue: {
    flexShrink: 1,
    color: "#40516b",
    fontSize: 14,
    textAlign: "right",
  },
  disclaimer: {
    color: "#64748b",
    fontSize: 12,
    lineHeight: 18,
  },
  glProbe: {
    width: 1,
    height: 1,
    opacity: 0,
  },
  header: { gap: 6, marginBottom: 2 },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "#e3e9f4",
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  tab: { flex: 1, alignItems: "center", borderRadius: 11, paddingVertical: 11 },
  tabActive: {
    backgroundColor: "#ffffff",
    shadowColor: "#15233b",
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  tabText: { color: "#52627a", fontSize: 15, fontWeight: "600" },
  tabTextActive: { color: "#15233b", fontWeight: "800" },
  placeholderCard: {
    backgroundColor: "#e9f1ff",
    borderRadius: 20,
    padding: 22,
    gap: 8,
  },
  placeholderTitle: { color: "#15233b", fontSize: 22, fontWeight: "800" },
  verdictCard: {
    alignItems: "center",
    borderWidth: 2,
    borderRadius: 24,
    padding: 24,
    gap: 10,
  },
  verdictGame: {
    color: "#40516b",
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
  verdictBadge: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  verdictIcon: { color: "#ffffff", fontSize: 40, fontWeight: "800" },
  verdictTitle: { fontSize: 24, fontWeight: "800", textAlign: "center" },
  verdictMessage: {
    color: "#40516b",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
  },
  verdictStats: {
    flexDirection: "row",
    alignSelf: "stretch",
    justifyContent: "space-around",
    marginTop: 6,
    paddingTop: 14,
    borderTopColor: "rgba(21,35,59,0.12)",
    borderTopWidth: 1,
  },
  verdictStat: { alignItems: "center", gap: 2 },
  verdictStatNumber: { fontSize: 24, fontWeight: "800" },
  verdictStatLabel: { color: "#52627a", fontSize: 12, fontWeight: "600" },
  catalogItemSelected: {
    backgroundColor: "#edf2ff",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingBottom: 8,
  },
  qrBox: {
    alignSelf: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e6ecf5",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  shareUrl: { color: "#315ee8", fontSize: 13, textAlign: "center" },
});

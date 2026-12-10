/* =========================================================
   Panel Administrativo - Aurae Beauty
   LÃ³gica de sesiÃ³n (Supabase Auth) + CRUD de productos.
   Regla de negocio: nunca se ejecuta DELETE. "Eliminar"
   un producto significa poner activo = false.
   ========================================================= */

const state = {
  user: null,
  products: [],
  search: "",
  filter: "todos",
  editingId: null,
  loading: false,
  productPage: 1,
  productPageSize: 50,
  productsCount: 0,
  productCounts: { total: 0, visibles: 0, ocultos: 0, sinStock: 0 },
  productsRequestId: 0,
  view: "productos",
  orders: [],
  orderSearch: "",
  orderFilter: "todos",
  orderLoading: false,
  orderLoadingOnce: false,
  openOrderId: null,
  orderDetails: {},
  orderComprobantes: {},
  orderTab: "detalle",
  comprobanteFormOrderId: null,
  comprobanteMode: null,
  comprobanteGallery: [],
  comprobanteGalleryIndex: 0,
  comprobanteSignedUrls: [],
  paymentImages: [],
  paymentSaving: false,
  backup: { desde: "", hasta: "", summary: null, loading: false, downloading: false },
  resenas: [],
  reviewFilter: "todas",
  reviewLoading: false,
  reviewLoadingOnce: false,
  editingReviewId: null,
  channel: null,
  videos: [],
  videoLoading: false,
  videoLoadingOnce: false,
  videoIndexLoaded: false,
  editingVideoId: null
};

const SELECT_PRODUCTOS =
  "id_producto, referencia, nombre, descripcion, precio, imagen_url, categoria, activo, tonos," +
  " en_oferta, precio_oferta, inventario ( cantidad_disponible, cantidad_reservada )";

const SELECT_PEDIDOS =
  "id_pedido, referencia, fecha, estado, total, origen_whatsapp, tipo_entrega, notas," +
  " clientes ( nombre, identificacion, telefono, direccion, ciudad )," +
  " pagos ( metodo, estado, monto )," +
  " envios ( direccion, estado, fecha_envio )";

const SELECT_DETALLE =
  "id_detalle, cantidad, precio, subtotal, tono, productos ( nombre, referencia )";

const SELECT_RESENAS = "*";

const ORDEN_ESTADOS = [
  { value: "todos", label: "Todos" },
  { value: "pendiente_pago", label: "Pendientes de pago" },
  { value: "pagado", label: "Pagados" },
  { value: "cancelado", label: "Cancelados" },
  { value: "en_despacho", label: "En despacho" },
  { value: "entregado", label: "Entregados" }
];

const ESTADOS_ENVIO = [
  { value: "preparando", label: "Preparando" },
  { value: "en_camino", label: "En camino" },
  { value: "entregado", label: "Entregado" }
];

const COMPROBANTE_BUCKET = "comprobantes";
const COMPROBANTE_MAX_BYTES = 5 * 1024 * 1024;
const COMPROBANTE_MAX_WIDTH = 1600;
const COMPROBANTE_QUALITY = 0.8;
const COMPROBANTE_MAX_IMAGES = 10;
const COMPROBANTE_METODOS = [
  { value: "transferencia", label: "Transferencia" },
  { value: "efectivo_contra_entrega", label: "Efectivo contra entrega" },
  { value: "efectivo_tienda", label: "Efectivo en tienda" }
];

/* ---------- utilidades ---------- */

function getSupabase() {
  if (!window.supabaseClient) {
    throw new Error("No se pudo cargar la conexiÃ³n con Supabase (js/supabaseClient.js).");
  }
  return window.supabaseClient;
}

function formatPrecio(valor) {
  const numero = Number(valor);
  if (!isFinite(numero)) return "$ 0";
  return "$ " + numero.toLocaleString("es-CO");
}

function escapeHtml(valor) {
  if (valor === null || valor === undefined) return "";
  return String(valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function actionButton(action, id, label, extraClass) {
  const btn = createEl("button", "btn-row-action" + (extraClass ? " " + extraClass : ""), label);
  btn.type = "button";
  btn.setAttribute("data-action", action);
  btn.setAttribute("data-id", String(id));
  return btn;
}

function applyStyles(el, styles) {
  Object.keys(styles).forEach((key) => {
    el.style[key] = styles[key];
  });
  return el;
}

function getInventario(producto) {
  const rel = producto.inventario;
  if (!rel) return null;
  if (Array.isArray(rel)) return rel.length ? rel[0] : null;
  return rel;
}

function getStock(producto) {
  const inv = getInventario(producto);
  if (inv && inv.cantidad_disponible !== null && inv.cantidad_disponible !== undefined) {
    return Number(inv.cantidad_disponible);
  }
  return 0;
}

function getReservado(producto) {
  const inv = getInventario(producto);
  if (inv && inv.cantidad_reservada !== null && inv.cantidad_reservada !== undefined) {
    return Number(inv.cantidad_reservada);
  }
  return 0;
}

function supabaseErrorMessage(error, fallback) {
  if (error && error.message) return String(error.message);
  if (typeof error === "string" && error.trim()) return error;
  return fallback || "Error desconocido.";
}

function translateError(error, contexto) {
  if (!error) {
    return (contexto || "OcurriÃ³ un error inesperado.") +
      " Vuelve a intentarlo en unos segundos.";
  }

  const code = error.code || "";
  const msg = error.message || "";

  if (code === "42501" || /row-level security|policy/i.test(msg)) {
    return "Permisos insuficientes (RLS). Tu usuario no tiene permiso para esta operaciÃ³n. " +
      "Ejecuta el script sql/rls_admin.sql en el editor SQL de Supabase.";
  }
  if (code === "PGRST116" || /no rows returned/i.test(msg)) {
    return "No se encontrÃ³ el registro. Puede que ya haya sido modificado por otra sesiÃ³n.";
  }
  if (code === "23505" || /duplicate key|unique/i.test(msg)) {
    return "Ya existe un registro con esa referencia. Usa una referencia distinta.";
  }
  if (code === "23503" || /foreign key/i.test(msg)) {
    return "No se puede guardar: hay datos relacionados que no permiten esta operaciÃ³n.";
  }
  if (/fetch|network|conexi/i.test(msg)) {
    return "No hay conexiÃ³n con el servidor. Revisa tu internet e intÃ©ntalo de nuevo.";
  }
  if (code === "PGRST301" || /jwt/i.test(msg)) {
    return "Tu sesiÃ³n expirÃ³ o no es vÃ¡lida. Cierra sesiÃ³n y vuelve a entrar.";
  }

  return (contexto ? contexto + ": " : "") + (msg || "error desconocido.");
}

function showToast(mensaje, tipo, titulo) {
  const cont = document.getElementById("toastContainer");
  if (!cont) return;
  const toast = createEl("div", "toast " + (tipo || "info"));
  if (titulo) toast.appendChild(createEl("strong", "", titulo));
  toast.appendChild(createEl("span", "", mensaje));
  cont.appendChild(toast);
  setTimeout(() => {
    toast.style.transition = "opacity .3s ease";
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

function showBox(id, visible) {
  const el = document.getElementById(id);
  if (el) el.style.display = visible ? "" : "none";
}

function setButtonsDisabled(disabled) {
  ["newProductBtn", "reloadBtn"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = disabled;
  });
  document.querySelectorAll(".btn-row-action").forEach((b) => {
    if (!b.closest("#productPagination")) b.disabled = disabled;
  });
  // Los selectores de envÃ­o se controlan por su propia peticiÃ³n.
  document.querySelectorAll("select.envio-select").forEach((s) => (s.disabled = disabled));
}

/* ---------- helpers de relaciones (1:1 o 1:N) ---------- */

function firstRel(rel) {
  if (!rel) return null;
  if (Array.isArray(rel)) return rel.length ? rel[0] : null;
  return rel;
}

function getCliente(pedido) {
  return firstRel(pedido.clientes);
}

function getPago(pedido) {
  return firstRel(pedido.pagos);
}

function getEnvio(pedido) {
  return firstRel(pedido.envios);
}

function isRecoge(pedido) {
  return pedido.tipo_entrega === "recoge";
}

function fmtFecha(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  });
}

function formatFecha(valor) {
  return fmtFecha(valor);
}

function isCashMetodo(valor) {
  const raw = String(valor || "").trim().toLowerCase();
  return raw === "efectivo_contra_entrega" ||
    raw === "efectivo_tienda" ||
    raw.includes("efectivo") ||
    raw.includes("contra entrega") ||
    raw.includes("contraentrega") ||
    raw.includes("tienda");
}

function metodoComprobanteLabel(valor) {
  const raw = String(valor || "").trim();
  const found = COMPROBANTE_METODOS.find((m) => m.value === raw);
  if (found) return found.label;
  const lower = raw.toLowerCase();
  if (lower.includes("contra") || lower.includes("entrega")) return "Efectivo contra entrega";
  if (lower.includes("tienda")) return "Efectivo en tienda";
  if (lower === "efectivo") return "Efectivo contra entrega";
  if (lower.includes("transfer") || lower.includes("bancol")) return "Transferencia";
  return raw ? raw.replace(/_/g, " ") : "-";
}

function pagoMetodoFormValue(pedido) {
  const pago = getPago(pedido);
  const raw = String((pago && pago.metodo) || "").toLowerCase();
  if (raw.includes("contra")) return "efectivo_contra_entrega";
  if (raw.includes("tienda")) return "efectivo_tienda";
  if (raw.includes("efectivo")) return "efectivo_contra_entrega";
  if (raw.includes("transfer") || raw.includes("bancol")) return "transferencia";
  return "transferencia";
}

function esCobroPedido(pedido) {
  return pedido && pedido.estado === "pendiente_pago" &&
    pagoMetodoFormValue(pedido) === "efectivo_contra_entrega";
}

function getOpenOrderPedido() {
  return state.orders.find((p) => String(p.id_pedido) === String(state.openOrderId)) || null;
}

function getComprobantePedido(idPedido) {
  return state.orderComprobantes[String(idPedido)] || null;
}

function comprobanteMetodoValor(c) {
  return c ? String(c.metodo || c.metodo_pago || "").trim() : "";
}

function comprobantePagadorValor(c) {
  return c ? String(c.pagador || c.quien_pago || c.quien_recibio || "").trim() : "";
}

function comprobanteMontoValor(c) {
  if (!c) return null;
  const raw = c.monto !== undefined && c.monto !== null ? c.monto : c.valor;
  const numero = Number(raw);
  return isFinite(numero) ? numero : null;
}

function comprobanteFechaValor(c) {
  return c ? (c.fecha || c.fecha_pago || c.creado_en || c.created_at || null) : null;
}

function comprobanteNotaValor(c) {
  return c ? String(c.nota || c.notas || "").trim() : "";
}

function comprobanteImagenPathValor(c) {
  return c ? (c.imagen_path || c.imagen || c.ruta_imagen || c.comprobante_path || null) : null;
}

function comprobanteImagenesValor(c) {
  if (!c) return [];
  const raw = c.imagenes;
  const single = comprobanteImagenPathValor(c);
  const paths = Array.isArray(raw)
    ? raw.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  if (single) {
    const path = String(single).trim();
    if (path && paths.indexOf(path) === -1) paths.unshift(path);
  }
  return paths;
}

function comprobanteImagenesCount(c) {
  return comprobanteImagenesValor(c).length;
}

function comprobanteRegistradoPorValor(c) {
  if (!c) return "";
  const raw = c.registrado_por || c.creado_por || c.registrado_por_email ||
    c.usuario_email || c.email || c.created_by_email || "";
  if (!raw) return "";
  if (state.user && state.user.id && String(state.user.id) === String(raw)) {
    return state.user.email || String(raw);
  }
  return String(raw).trim();
}

function nowBogotaInputValue() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const map = {};
  parts.forEach((p) => { map[p.type] = p.value; });
  return map.year + "-" + map.month + "-" + map.day + "T" + map.hour + ":" + map.minute;
}

function bogotaLocalToIso(valor) {
  if (!valor) return null;
  const raw = String(valor).trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(raw)) return null;
  const normalized = raw.length === 16 ? raw + ":00" : raw;
  return normalized + "-05:00";
}

function estadoEnvioLabel(valor) {
  const found = ESTADOS_ENVIO.find((e) => e.value === valor);
  return found ? found.label : (valor || "-");
}

function estadoPedidoLabel(valor) {
  const found = ORDEN_ESTADOS.find((e) => e.value === valor);
  if (found) return found.label;
  return String(valor || "-").replace(/_/g, " ");
}

/* ---------- autenticaciÃ³n ---------- */

async function init() {
  bindEvents();
  if (typeof bindVideoEvents === 'function') bindVideoEvents();
  if (typeof bindProductEvents === 'function') bindProductEvents();

  if (!window.supabase || !window.supabaseClient) {
    showLogin();
    showToast(
      "No se cargÃ³ el SDK de Supabase o la configuraciÃ³n. Revisa js/supabaseClient.js.",
      "error",
      "Error de configuraciÃ³n"
    );
    return;
  }

  try {
    const sb = getSupabase();
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;

    if (data && data.session) {
      await enterPanel(data.session.user);
    } else {
      showLogin();
    }
  } catch (error) {
    showLogin();
    showToast(translateError(error, "No se pudo verificar la sesiÃ³n"), "error");
  }

  getSupabase().auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" || !session) {
      unsubscribeRealtime();
      state.user = null;
      state.products = [];
      state.productCounts = { total: 0, visibles: 0, ocultos: 0, sinStock: 0 };
      state.productsCount = 0;
      state.productPage = 1;
      state.orders = [];
      state.orderDetails = {};
      state.orderComprobantes = {};
      state.openOrderId = null;
      state.comprobanteFormOrderId = null;
      state.comprobanteMode = null;
      state.comprobanteGallery = [];
      state.comprobanteGalleryIndex = 0;
      state.comprobanteSignedUrls = [];
      state.paymentSaving = false;
      closeOrderModal();
      clearPaymentImages();
      closeComprobanteLightbox();
      state.resenas = [];
      state.reviewLoadingOnce = false;
      showLogin();
      return;
    }
    if (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "INITIAL_SESSION") {
      if (!state.user) enterPanel(session.user);
    }
  });
}

function showLogin() {
  document.getElementById("loginScreen").style.display = "flex";
  document.getElementById("panelScreen").style.display = "none";
  const pwd = document.getElementById("loginPassword");
  if (pwd) pwd.value = "";
}

function showPanel() {
  document.getElementById("loginScreen").style.display = "none";
  document.getElementById("panelScreen").style.display = "block";
}

async function enterPanel(user) {
  state.user = user;
  showPanel();
  const label = document.getElementById("adminUser");
  if (label) label.textContent = (user && user.email) || "";
  await loadProducts();
  subscribeRealtime();
}

function handleLogin(event) {
  event.preventDefault();
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;
  const errorBox = document.getElementById("loginError");
  const btn = document.getElementById("loginBtn");

  errorBox.classList.remove("visible");

  if (!email || !password) {
    errorBox.textContent = "Ingresa tu correo y tu contraseÃ±a.";
    errorBox.classList.add("visible");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Ingresando...";

  (async () => {
    try {
      const sb = getSupabase();
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await enterPanel(data.user);
      showToast("SesiÃ³n iniciada correctamente.", "success");
    } catch (error) {
      const msg = (error && /invalid login credentials/i.test(error.message || ""))
        ? "Correo o contraseÃ±a incorrectos."
        : translateError(error, "No se pudo iniciar sesiÃ³n");
      errorBox.textContent = msg;
      errorBox.classList.add("visible");
    } finally {
      btn.disabled = false;
      btn.textContent = "Ingresar";
    }
  })();
}

async function handleLogout() {
  try {
    const { error } = await getSupabase().auth.signOut();
    if (error) throw error;
  } catch (error) {
    showToast(translateError(error, "No se pudo cerrar sesiÃ³n"), "error");
  } finally {
    unsubscribeRealtime();
    state.user = null;
    state.products = [];
    state.orders = [];
    state.orderDetails = {};
    state.orderComprobantes = {};
    state.openOrderId = null;
    state.comprobanteFormOrderId = null;
    state.comprobanteMode = null;
    state.comprobanteGallery = [];
    state.comprobanteGalleryIndex = 0;
    state.comprobanteSignedUrls = [];
    state.paymentSaving = false;
    closeOrderModal();
    clearPaymentImages();
    closeComprobanteLightbox();
    state.resenas = [];
    state.reviewLoadingOnce = false;
    render();
    renderOrders();
    renderResenas();
    showLogin();
  }
}

/* ---------- carga de datos ---------- */

function productSearchFilter(term) {
  const clean = String(term || "")
    .replace(/[%_,()\\"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return "%" + clean + "%";
}

function applyProductFilters(query, stockIds) {
  if (state.filter === "activo") {
    query = query.eq("activo", true);
  } else if (state.filter === "inactivo") {
    query = query.eq("activo", false);
  } else if (state.filter === "stock0") {
    query = stockIds && stockIds.length
      ? query.in("id_producto", stockIds)
      : query.eq("id_producto", -1);
  }

  const term = state.search.trim();
  if (term) {
    const pattern = productSearchFilter(term);
    query = query.or("referencia.ilike." + pattern + ",nombre.ilike." + pattern);
  }

  return query;
}

async function getStock0ProductIds(sb) {
  const ids = [];
  const seen = new Set();
  const batchSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await sb
      .from("inventario")
      .select("id_producto")
      .lte("cantidad_disponible", 0)
      .range(from, from + batchSize - 1);
    if (error) throw error;

    const chunk = Array.isArray(data) ? data : [];
    chunk.forEach((row) => {
      const id = row && row.id_producto;
      if (id !== null && id !== undefined && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    });
    if (chunk.length < batchSize) break;
    from += batchSize;
  }

  return ids;
}

async function countProductRows(query) {
  const { count, error } = await query;
  if (error) throw error;
  return Number(count || 0);
}

async function loadProductCounts(sb, stockIds) {
  const selectCount = () => sb.from("productos").select("id_producto", { count: "exact", head: true });
  const stock0Query = stockIds && stockIds.length
    ? selectCount().in("id_producto", stockIds)
    : selectCount().eq("id_producto", -1);

  const [total, visibles, ocultos, sinStock, filtrados] = await Promise.all([
    countProductRows(selectCount()),
    countProductRows(selectCount().eq("activo", true)),
    countProductRows(selectCount().eq("activo", false)),
    countProductRows(stock0Query),
    countProductRows(applyProductFilters(selectCount(), stockIds))
  ]);

  return { total, visibles, ocultos, sinStock, filtrados };
}

function normalizeProductPage() {
  const totalPages = Math.max(1, Math.ceil(state.productsCount / state.productPageSize));
  state.productPage = Math.min(totalPages, Math.max(1, state.productPage));
}

async function loadProducts() {
  const requestId = ++state.productsRequestId;
  state.loading = true;
  setButtonsDisabled(true);
  showBox("loadingBox", true);
  showBox("errorBox", false);
  showBox("emptyBox", false);
  showBox("tableWrap", false);
  showBox("productPagination", false);
  const mobile = document.getElementById("adminMobileCards");
  if (mobile) mobile.textContent = "";

  try {
    const sb = getSupabase();
    const stockIds = state.filter === "stock0" ? await getStock0ProductIds(sb) : [];
    const counts = await loadProductCounts(sb, stockIds);
    if (requestId !== state.productsRequestId) return;

    state.productCounts = counts;
    state.productsCount = counts.filtrados;
    normalizeProductPage();

    const desde = (state.productPage - 1) * state.productPageSize;
    const hasta = desde + state.productPageSize - 1;

    let query = sb
      .from("productos")
      .select(SELECT_PRODUCTOS)
      .order("referencia", { ascending: true })
      .range(desde, hasta);
    query = applyProductFilters(query, stockIds);

    const { data, error } = await query;
    if (error) throw error;
    if (requestId !== state.productsRequestId) return;

    state.products = Array.isArray(data) ? data : [];
    state.loading = false;
    render();
  } catch (error) {
    if (requestId !== state.productsRequestId) return;
    showBox("loadingBox", false);
    showBox("errorBox", true);
    showBox("productPagination", false);
    document.getElementById("errorMessage").textContent =
      translateError(error, "Error al consultar productos");
  } finally {
    if (requestId === state.productsRequestId) {
      showBox("loadingBox", false);
      state.loading = false;
      setButtonsDisabled(false);
    }
  }
}

function render() {
  updateStats();
  showBox("loadingBox", false);
  showBox("errorBox", false);

  if (!state.products.length) {
    showBox("tableWrap", false);
    const mobile = document.getElementById("adminMobileCards");
    if (mobile) mobile.textContent = "";
    showBox("emptyBox", true);
    document.querySelector("#emptyBox .state-title").textContent = "No hay productos con estos filtros";
    document.getElementById("emptyMessage").textContent =
      "Ajusta la bÃºsqueda o el filtro, o crea el primer producto.";
    updatePagination();
    return;
  }

  showBox("emptyBox", false);
  renderTable(state.products);
  renderMobileCards(state.products);
  updatePagination();
}

function updateStats() {
  document.getElementById("statTotal").textContent = state.productCounts.total;
  document.getElementById("statVisible").textContent = state.productCounts.visibles;
  document.getElementById("statOculto").textContent = state.productCounts.ocultos;
  document.getElementById("statSinStock").textContent = state.productCounts.sinStock;
}

function updatePagination() {
  const wrap = document.getElementById("productPagination");
  if (!wrap) return;

  if (!state.products.length) {
    showBox("productPagination", false);
    return;
  }

  const desde = (state.productPage - 1) * state.productPageSize + 1;
  const hasta = desde + state.products.length - 1;
  const totalPages = Math.max(1, Math.ceil(state.productsCount / state.productPageSize));
  const info = document.getElementById("productPageInfo");
  if (info) info.textContent = "Mostrando " + desde + "â€“" + hasta + " de " + state.productsCount;

  const prev = document.getElementById("prevProductPageBtn");
  const next = document.getElementById("nextProductPageBtn");
  if (prev) prev.disabled = state.productPage <= 1;
  if (next) next.disabled = state.productPage >= totalPages;

  showBox("productPagination", true);
}

function changeProductPage(delta) {
  const totalPages = Math.max(1, Math.ceil(state.productsCount / state.productPageSize));
  const nextPage = Math.min(totalPages, Math.max(1, state.productPage + delta));
  if (nextPage === state.productPage) return;
  state.productPage = nextPage;
  loadProducts();
}

function stockBadgeNode(stock) {
  const cls = stock <= 0 ? "stock-badge zero" : stock <= 3 ? "stock-badge low" : "stock-badge";
  return createEl("span", cls, stock);
}

function visibilityBadgeNode(activo) {
  return createEl("span", "badge " + (activo ? "visible" : "oculto"), activo ? "Visible" : "Oculto");
}

function imageNode(p, sizeClass) {
  const cls = sizeClass || "cell-img";
  if (p.imagen_url) {
    const img = createEl("img", cls);
    img.src = String(p.imagen_url);
    img.alt = "";
    img.addEventListener("error", () => { img.style.visibility = "hidden"; }, { once: true });
    return img;
  }
  return createEl("div", cls, "sin imagen");
}

function productActionsNode(p) {
  const wrap = document.createDocumentFragment();
  wrap.appendChild(actionButton("edit", p.id_producto, "Editar"));
  wrap.appendChild(actionButton("toggle", p.id_producto, p.activo ? "Ocultar" : "Mostrar", "warn"));
  return wrap;
}

function productOfferText(p) {
  if (p.en_oferta && p.precio_oferta !== null && p.precio_oferta !== undefined) {
    return formatPrecio(p.precio_oferta);
  }
  return "-";
}

function renderTable(list) {
  const body = document.getElementById("adminTableBody");
  body.textContent = "";

  list.forEach((p) => {
    const stock = getStock(p);
    const reservado = getReservado(p);
    const tr = createEl("tr");
    if (!p.activo) tr.className = "is-hidden";

    let td = createEl("td");
    td.appendChild(imageNode(p));
    tr.appendChild(td);

    tr.appendChild(createEl("td", "cell-ref", p.referencia));
    tr.appendChild(createEl("td", "cell-name", p.nombre));
    tr.appendChild(createEl("td", "", p.categoria || "-"));
    tr.appendChild(createEl("td", "cell-price", formatPrecio(p.precio)));
    tr.appendChild(createEl("td", "cell-price", productOfferText(p)));

    td = createEl("td", "cell-stock");
    td.appendChild(stockBadgeNode(stock));
    if (reservado > 0) {
      td.appendChild(createEl("br"));
      const small = createEl("small", "", "res. " + reservado);
      small.style.color = "#6B7280";
      td.appendChild(small);
    }
    tr.appendChild(td);

    td = createEl("td", "cell-stock");
    td.appendChild(visibilityBadgeNode(p.activo));
    tr.appendChild(td);

    td = createEl("td", "cell-actions");
    td.appendChild(productActionsNode(p));
    tr.appendChild(td);

    body.appendChild(tr);
  });

  showBox("tableWrap", true);
}

function renderMobileCards(list) {
  const cont = document.getElementById("adminMobileCards");
  cont.textContent = "";

  list.forEach((p) => {
    const card = createEl("div", "m-card");
    if (!p.activo) card.style.opacity = "0.6";
    card.appendChild(imageNode(p, "m-card-img"));

    const body = createEl("div", "m-card-body");
    const top = createEl("div", "m-card-top");
    top.appendChild(createEl("div", "m-card-name", p.nombre));
    top.appendChild(visibilityBadgeNode(p.activo));
    body.appendChild(top);

    const meta = createEl("div", "m-card-meta");
    meta.appendChild(createEl("span", "", "Ref. " + p.referencia));
    meta.appendChild(createEl("span", "", "CategorÃ­a: " + (p.categoria || "-")));
    meta.appendChild(createEl("span", "", formatPrecio(p.precio)));
    meta.appendChild(createEl("span", "", "Oferta: " + productOfferText(p)));
    const stockSpan = createEl("span", "", "Stock: ");
    stockSpan.appendChild(stockBadgeNode(getStock(p)));
    meta.appendChild(stockSpan);
    body.appendChild(meta);

    const actions = createEl("div", "m-card-actions");
    actions.appendChild(productActionsNode(p));
    body.appendChild(actions);

    card.appendChild(body);
    cont.appendChild(card);
  });
}

/* ---------- modal ---------- */

function parseFormTonos(valor) {
  const seen = new Set();
  return String(valor || "")
    .split(/\r?\n/)
    .map((linea) => linea.replace(/\s+/g, " ").trim().replace(/^\d+\.\s*/, "").trim())
    .filter((tono) => {
      const key = tono.toLocaleLowerCase("es");
      if (!tono || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function openProductModal(producto) {
  state.editingId = producto ? producto.id_producto : null;

  document.getElementById("modalTitle").textContent = producto ? "Editar producto" : "Nuevo producto";
  document.getElementById("modalSubtitle").textContent = producto
    ? "Referencia " + producto.referencia + " - actualiza los datos y guarda."
    : "Completa los datos. El stock se guarda en la tabla de inventario.";

  const modalError = document.getElementById("modalError");
  modalError.classList.remove("visible");
  modalError.textContent = "";

  const referencia = document.getElementById("fReferencia");
  referencia.value = producto ? producto.referencia || "" : "";
  referencia.readOnly = !!producto;
  document.getElementById("fNombre").value = producto ? producto.nombre || "" : "";
  document.getElementById("fCategoria").value = producto ? producto.categoria || "" : "";
  document.getElementById("fDescripcion").value = producto ? producto.descripcion || "" : "";
  document.getElementById("fTonos").value = producto && Array.isArray(producto.tonos)
    ? producto.tonos.join("\n")
    : "";
  document.getElementById("fStock").value = producto ? getStock(producto) : 0;
  document.getElementById("fPrecio").value = producto ? producto.precio : "";
  document.getElementById("fPrecioOferta").value = producto && producto.en_oferta && producto.precio_oferta !== null && producto.precio_oferta !== undefined
    ? producto.precio_oferta
    : "";
  document.getElementById("fActivo").checked = producto ? !!producto.activo : true;

  fillCategoryList();
  document.querySelectorAll("#productForm .form-group").forEach((g) => g.classList.remove("error"));

  document.getElementById("productModal").classList.add("active");
  setTimeout(() => (producto ? document.getElementById("fNombre") : referencia).focus(), 80);
}

function closeProductModal() {
  document.getElementById("productModal").classList.remove("active");
  document.getElementById("productForm").reset();
  document.getElementById("fReferencia").readOnly = false;
  document.getElementById("fActivo").checked = true;
  const btn = document.getElementById("productSubmitBtn");
  btn.disabled = false;
  btn.textContent = "Guardar producto";
  document.querySelectorAll("#productForm .form-group").forEach((g) => g.classList.remove("error"));
  state.editingId = null;
}

function fillCategoryList() {
  const list = document.getElementById("categoryList");
  const categorias = [];
  state.products.forEach((p) => {
    const c = (p.categoria || "").trim();
    if (c && categorias.indexOf(c) === -1) categorias.push(c);
  });
  categorias.sort();
  list.textContent = "";
  categorias.forEach((c) => {
    const option = document.createElement("option");
    option.value = c;
    option.textContent = c;
    list.appendChild(option);
  });
}

function showFieldError(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const group = input.closest(".form-group");
  if (group) group.classList.add("error");
}

function validateProductForm() {
  document.querySelectorAll("#productForm .form-group").forEach((g) => g.classList.remove("error"));

  const errores = [];
  const referencia = document.getElementById("fReferencia").value.trim();
  const nombre = document.getElementById("fNombre").value.trim();
  const categoria = document.getElementById("fCategoria").value.trim();
  const precioRaw = document.getElementById("fPrecio").value.trim();
  const stockRaw = document.getElementById("fStock").value.trim();
  const ofertaRaw = document.getElementById("fPrecioOferta").value.trim();
  const descripcionRaw = document.getElementById("fDescripcion").value;

  const precio = Number(precioRaw);
  const precioValido = precioRaw !== "" && Number.isFinite(precio) && precio > 0;
  const stock = Number(stockRaw);
  const stockValido = stockRaw !== "" && Number.isInteger(stock) && stock >= 0;

  if (!referencia) {
    showFieldError("fReferencia");
    errores.push("La referencia es obligatoria.");
  }
  if (!nombre) {
    showFieldError("fNombre");
    errores.push("El nombre es obligatorio.");
  }
  if (!categoria) {
    showFieldError("fCategoria");
    errores.push("La categorÃ­a es obligatoria.");
  }
  if (!precioValido) {
    showFieldError("fPrecio");
    errores.push("El precio debe ser un nÃºmero mayor que 0.");
  }
  if (!stockValido) {
    showFieldError("fStock");
    errores.push("La cantidad disponible debe ser un entero mayor o igual a 0.");
  }

  let precioOferta = null;
  if (ofertaRaw !== "") {
    const oferta = Number(ofertaRaw);
    if (!Number.isFinite(oferta) || oferta <= 0 || !precioValido || oferta >= precio) {
      showFieldError("fPrecioOferta");
      errores.push("El precio de oferta debe ser mayor que 0 y menor que el precio.");
    } else {
      precioOferta = oferta;
    }
  }

  return {
    ok: errores.length === 0,
    message: errores.join(" "),
    values: {
      referencia,
      nombre,
      categoria,
      descripcion: descripcionRaw.trim() === "" ? null : descripcionRaw,
      tonos: parseFormTonos(document.getElementById("fTonos").value),
      precio,
      stock,
      precioOferta,
      activo: document.getElementById("fActivo").checked
    }
  };
}

/* ---------- escrituras ---------- */

async function handleSubmit(event) {
  event.preventDefault();

  const modalError = document.getElementById("modalError");
  modalError.classList.remove("visible");

  const resultado = validateProductForm();
  if (!resultado.ok) {
    modalError.textContent = resultado.message || "Revisa los campos marcados en rojo.";
    modalError.classList.add("visible");
    return;
  }

  const values = resultado.values;
  const payload = {
    referencia: values.referencia,
    nombre: values.nombre,
    categoria: values.categoria,
    descripcion: values.descripcion,
    tonos: values.tonos,
    precio: values.precio,
    en_oferta: values.precioOferta !== null,
    precio_oferta: values.precioOferta,
    activo: values.activo
  };
  const editando = state.editingId !== null;

  const btn = document.getElementById("productSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const sb = getSupabase();
    let idProducto = state.editingId;

    if (editando) {
      const { data, error } = await sb
        .from("productos")
        .update(payload)
        .eq("id_producto", idProducto)
        .select("id_producto")
        .single();
      if (error) throw error;
      idProducto = data ? data.id_producto : idProducto;
    } else {
      const { data, error } = await sb
        .from("productos")
        .insert(payload)
        .select("id_producto")
        .single();
      if (error) throw error;
      idProducto = data ? data.id_producto : null;
      if (!idProducto) throw new Error("No se obtuvo el id del producto creado.");
    }

    const { data: inventarioData, error: errorInv } = await sb
      .from("inventario")
      .update({ cantidad_disponible: values.stock })
      .eq("id_producto", idProducto)
      .select("id_producto");

    if (errorInv) throw errorInv;
    if (!Array.isArray(inventarioData) || !inventarioData.length) {
      throw new Error("No se encontrÃ³ la fila de inventario creada por el trigger crear_inventario_inicial.");
    }

    closeProductModal();
    await loadProducts();
    showToast("Producto guardado", "success");
  } catch (error) {
    const duplicado = error && (error.code === "23505" || /duplicate key|unique/i.test(String(error.message || "")));
    const msg = duplicado
      ? "Ya existe un producto con esa referencia"
      : translateError(error, "No se pudo guardar el producto");
    modalError.textContent = msg;
    modalError.classList.add("visible");
    showToast(msg, "error", "Error al guardar");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar producto";
  }
}

async function toggleActivo(idProducto) {
  const producto = state.products.find((p) => String(p.id_producto) === String(idProducto));
  if (!producto) return;

  const nuevoValor = !producto.activo;
  const mensaje = nuevoValor
    ? "Â¿Mostrar este producto en el catÃ¡logo?"
    : "Â¿Ocultar este producto del catÃ¡logo? No se eliminarÃ¡.";
  if (!confirm(mensaje)) return;

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("productos")
      .update({ activo: nuevoValor })
      .eq("id_producto", producto.id_producto)
      .select("id_producto, activo")
      .single();

    if (error) throw error;

    await loadProducts();
    showToast(
      nuevoValor
        ? "El producto volviÃ³ a ser visible en el catÃ¡logo."
        : "El producto se ocultÃ³ del catÃ¡logo (no se eliminÃ³).",
      "success"
    );
  } catch (error) {
    showToast(translateError(error, "No se pudo cambiar el estado"), "error", "Error");
  }
}

/* =========================================================
   RESEÃ‘AS - carga, estados y moderaciÃ³n
   La pÃ¡gina pÃºblica solo muestra las reseÃ±as con aprobada = true.
   Nunca se borra una reseÃ±a: Publicar/Ocultar cambia aprobada y
   revisada. Editar no cambia el estado de publicaciÃ³n.
   ========================================================= */

const RESENA_FILTROS = [
  { value: "todas", label: "Todas" },
  { value: "pendientes", label: "Pendientes" },
  { value: "publicadas", label: "Publicadas" },
  { value: "ocultas", label: "Ocultas" }
];

const RESENA_ESTADO_SINGULAR = {
  pendientes: "pendiente",
  publicadas: "publicada",
  ocultas: "oculta"
};

function getReviewName(r) {
  return (r && (r.nombre || r.nombre_cliente)) || "";
}

function estadoResena(r) {
  if (r && r.aprobada) return { key: "publicada", label: "Publicada", badge: "visible" };
  if (r && r.revisada) return { key: "oculta", label: "Oculta", badge: "oculto" };
  return { key: "pendiente", label: "Pendiente", badge: "pendiente" };
}

function estrellasNode(valor) {
  const v = Math.max(0, Math.min(5, parseInt(valor) || 0));
  const span = createEl("span", "rev-stars");
  span.setAttribute("aria-label", v + " de 5");
  span.textContent = "â˜…".repeat(v) + "â˜†".repeat(5 - v);
  return span;
}

function filteredResenas() {
  return state.resenas.filter((r) => {
    if (state.reviewFilter === "todas") return true;
    return estadoResena(r).key === RESENA_ESTADO_SINGULAR[state.reviewFilter];
  });
}

async function loadResenas() {
  if (state.reviewLoading) return;
  state.reviewLoading = true;
  showBox("revLoadingBox", true);
  showBox("revErrorBox", false);
  showBox("revEmptyBox", false);
  showBox("revTableWrap", false);
  document.getElementById("revMobileCards").textContent = "";

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("resenas")
      .select(SELECT_RESENAS)
      .order("creado_en", { ascending: false });

    if (error) throw error;

    state.resenas = Array.isArray(data) ? data : [];
    state.reviewLoadingOnce = true;
    state.reviewLoading = false;
    renderResenas();
  } catch (error) {
    showBox("revLoadingBox", false);
    showBox("revErrorBox", true);
    document.getElementById("revErrorMessage").textContent =
      translateError(error, "Error al consultar reseÃ±as");
  } finally {
    state.reviewLoading = false;
  }
}

function renderResenas() {
  showBox("revLoadingBox", false);
  if (state.reviewLoading) return;

  renderReviewChips();

  const tabCount = document.getElementById("tabResenasCount");
  if (tabCount) tabCount.textContent = state.resenas.length;

  const list = filteredResenas();

  if (!state.resenas.length) {
    showBox("revErrorBox", false);
    showBox("revTableWrap", false);
    document.getElementById("revMobileCards").textContent = "";
    showBox("revEmptyBox", true);
    document.getElementById("revEmptyTitle").textContent = "TodavÃ­a no hay reseÃ±as";
    document.getElementById("revEmptyMessage").textContent =
      "Las reseÃ±as que envÃ­en tus clientas aparecerÃ¡n aquÃ­.";
    return;
  }

  if (!list.length) {
    showBox("revErrorBox", false);
    showBox("revTableWrap", false);
    document.getElementById("revMobileCards").textContent = "";
    showBox("revEmptyBox", true);
    document.getElementById("revEmptyTitle").textContent = "Sin resultados";
    document.getElementById("revEmptyMessage").textContent =
      "Ninguna reseÃ±a coincide con el filtro seleccionado.";
    return;
  }

  showBox("revEmptyBox", false);
  renderResenasTable(list);
  renderResenasMobile(list);
}

function renderReviewChips() {
  const cont = document.getElementById("reviewChips");
  if (!cont) return;

  cont.textContent = "";
  RESENA_FILTROS.forEach((opt) => {
    const n = opt.value === "todas"
      ? state.resenas.length
      : state.resenas.filter((r) => estadoResena(r).key === RESENA_ESTADO_SINGULAR[opt.value]).length;
    const btn = createEl("button", "chip" + (state.reviewFilter === opt.value ? " active" : ""));
    btn.type = "button";
    btn.setAttribute("data-review-filter", opt.value);
    btn.appendChild(document.createTextNode(opt.label));
    btn.appendChild(createEl("span", "chip-n", n));
    cont.appendChild(btn);
  });
}

function resenaAccionesNode(r) {
  const frag = document.createDocumentFragment();
  frag.appendChild(actionButton("resena-publicar", r.id_resena, "Publicar"));
  frag.appendChild(actionButton("resena-ocultar", r.id_resena, "Ocultar", "warn"));
  frag.appendChild(actionButton("resena-editar", r.id_resena, "Editar"));
  return frag;
}

function renderResenasTable(list) {
  const tbody = document.getElementById("revTableBody");
  tbody.textContent = "";

  list.forEach((r) => {
    const st = estadoResena(r);
    const tr = createEl("tr", st.key === "publicada" ? "" : "is-hidden");

    const tdNombre = createEl("td");
    tdNombre.appendChild(createEl("strong", null, getReviewName(r) || "AnÃ³nima"));
    tr.appendChild(tdNombre);

    const tdEstrellas = createEl("td");
    tdEstrellas.appendChild(estrellasNode(r.calificacion));
    tr.appendChild(tdEstrellas);

    tr.appendChild(createEl("td", "cell-comment", r.comentario || ""));

    const tdFecha = createEl("td", null, formatFecha(r.creado_en));
    tdFecha.style.whiteSpace = "nowrap";
    tr.appendChild(tdFecha);

    const tdEstado = createEl("td");
    tdEstado.appendChild(createEl("span", "badge " + st.badge, st.label));
    tr.appendChild(tdEstado);

    const tdAcciones = createEl("td", "cell-actions");
    tdAcciones.appendChild(resenaAccionesNode(r));
    tr.appendChild(tdAcciones);

    tbody.appendChild(tr);
  });

  showBox("revTableWrap", true);
}

function renderResenasMobile(list) {
  const cont = document.getElementById("revMobileCards");
  cont.textContent = "";

  list.forEach((r) => {
    const st = estadoResena(r);
    const card = createEl("div", "m-card");
    if (st.key !== "publicada") card.style.opacity = "0.75";

    const body = createEl("div", "m-card-body");
    const top = createEl("div", "m-card-top");
    top.appendChild(createEl("div", "m-card-name", getReviewName(r) || "AnÃ³nima"));
    top.appendChild(createEl("span", "badge " + st.badge, st.label));
    body.appendChild(top);

    const meta = createEl("div", "m-card-meta");
    meta.appendChild(estrellasNode(r.calificacion));
    meta.appendChild(createEl("span", null, formatFecha(r.creado_en)));
    body.appendChild(meta);

    body.appendChild(createEl("p", "m-card-comment", r.comentario || ""));

    const actions = createEl("div", "m-card-actions");
    actions.appendChild(resenaAccionesNode(r));
    body.appendChild(actions);

    card.appendChild(body);
    cont.appendChild(card);
  });
}

async function setResenaEstado(idResena, aprobada) {
  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("resenas")
      .update({ aprobada: aprobada, revisada: true })
      .eq("id_resena", idResena)
      .select()
      .single();

    if (error) throw error;

    const idx = state.resenas.findIndex((r) => String(r.id_resena) === String(idResena));
    if (idx !== -1 && data) state.resenas[idx] = data;
    renderResenas();
    showToast(
      aprobada
        ? "ReseÃ±a publicada. Ya se ve en la pÃ¡gina pÃºblica."
        : "ReseÃ±a ocultada. DejÃ³ de verse en la pÃ¡gina pÃºblica.",
      "success"
    );
  } catch (error) {
    showToast(translateError(error, "No se pudo actualizar la reseÃ±a"), "error", "Error");
  }
}

function openReviewModal(idResena) {
  const r = state.resenas.find((x) => String(x.id_resena) === String(idResena));
  if (!r) return;

  state.editingReviewId = idResena;

  const err = document.getElementById("revModalError");
  err.classList.remove("visible");
  err.textContent = "";

  document.getElementById("revfNombre").value = getReviewName(r) || "";
  document.getElementById("revfCalificacion").value = String(parseInt(r.calificacion) || 5);
  document.getElementById("revfComentario").value = r.comentario || "";

  document.getElementById("reviewModal").classList.add("active");
}

function closeReviewModal() {
  document.getElementById("reviewModal").classList.remove("active");
  state.editingReviewId = null;
}

async function handleReviewEditSubmit(event) {
  event.preventDefault();
  if (state.editingReviewId === null) return;

  const err = document.getElementById("revModalError");
  err.classList.remove("visible");

  const nombre = document.getElementById("revfNombre").value.trim();
  const calificacion = parseInt(document.getElementById("revfCalificacion").value) || 0;
  const comentario = document.getElementById("revfComentario").value.trim();

  if (!nombre || !comentario || calificacion < 1 || calificacion > 5) {
    err.textContent = "Revisa el nombre, la calificaciÃ³n (1 a 5) y el comentario.";
    err.classList.add("visible");
    return;
  }

  const btn = document.getElementById("revSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("resenas")
      .update({ nombre_cliente: nombre, calificacion: calificacion, comentario: comentario })
      .eq("id_resena", state.editingReviewId)
      .select()
      .single();

    if (error) throw error;

    const idx = state.resenas.findIndex((r) => String(r.id_resena) === String(state.editingReviewId));
    if (idx !== -1 && data) state.resenas[idx] = data;
    closeReviewModal();
    renderResenas();
    showToast("ReseÃ±a actualizada correctamente.", "success");
  } catch (error) {
    const msg = translateError(error, "No se pudo guardar la reseÃ±a");
    err.textContent = msg;
    err.classList.add("visible");
    showToast(msg, "error", "Error al guardar");
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar cambios";
  }
}

/* =========================================================
   VIDEOS - listado, ediciÃ³n e importaciÃ³n desde Excel
   Regla: nunca se elimina un video. Ocultar = activo = false.
   ========================================================= */

const VIDEO_BUCKET = "Videos_cat";
const VIDEO_MAX_BYTES = 12 * 1024 * 1024;
const VIDEO_WARN_BYTES = 6 * 1024 * 1024;
const VIDEO_SELECT = "id_video, titulo, descripcion, video_url, activo, miniatura_url, archivo";
const VIDEO_WEIGHTS_KEY = "auraeVideoPesos";

const videoImportState = {
  excelRows: [],
  excelFileName: "",
  files: [],
  items: [],
  running: false
};

function readVideoWeights() {
  try {
    const parsed = JSON.parse(localStorage.getItem(VIDEO_WEIGHTS_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

let videoWeights = readVideoWeights();

function saveVideoWeights() {
  try {
    localStorage.setItem(VIDEO_WEIGHTS_KEY, JSON.stringify(videoWeights));
  } catch (e) {
    /* almacenamiento no disponible */
  }
}

function normalizeTextKey(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function importCompareKey(valor) {
  return String(valor || "")
    .normalize("NFC")
    .trim()
    .toLowerCase();
}

function videoMatchKey(name) {
  const base = String(name || "").split(/[\\/]/).pop();
  return importCompareKey(base);
}

function cleanVideoFileName(name) {
  const raw = String(name || "").split(/[\\/]/).pop().trim();
  const dot = raw.lastIndexOf(".");
  let base = dot > 0 ? raw.slice(0, dot) : raw;
  let ext = dot > 0 ? raw.slice(dot + 1).toLowerCase() : "mp4";

  base = base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .toLowerCase();

  ext = ext.replace(/[^a-z0-9]/g, "") || "mp4";
  if (!base) base = "video";
  return base + "." + ext;
}

function videoFileKey(name) {
  const raw = String(name || "").trim();
  return raw ? cleanVideoFileName(raw) : "";
}

function thumbnailFileName(cleanName) {
  return cleanName.replace(/\.[^.]+$/, "") + "_poster.webp";
}

function isMp4Name(name) {
  return /\.mp4$/i.test(String(name || "").trim());
}

function isMp4File(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  return type === "video/mp4" || (!type && isMp4Name(file.name)) || isMp4Name(file.name);
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!isFinite(value) || value < 0) return "Peso desconocido";
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(0) + " KB";
  return (value / (1024 * 1024)).toFixed(1) + " MB";
}

function getVideoWeight(archivo) {
  const key = videoFileKey(archivo);
  return key && videoWeights[key] ? Number(videoWeights[key]) : null;
}

function setVideoWeight(archivo, bytes) {
  const key = videoFileKey(archivo);
  if (!key || !isFinite(Number(bytes))) return;
  videoWeights[key] = Number(bytes);
  saveVideoWeights();
}

function getPublicVideoUrl(name) {
  return getSupabase().storage.from(VIDEO_BUCKET).getPublicUrl(name).data.publicUrl;
}

async function uploadVideoToBucket(file, cleanName) {
  const sb = getSupabase();
  const { error } = await sb.storage.from(VIDEO_BUCKET).upload(cleanName, file, {
    cacheControl: "31536000",
    upsert: true,
    contentType: file.type || "video/mp4"
  });
  if (error) throw error;
  return getPublicVideoUrl(cleanName);
}

async function uploadThumbToBucket(blob, thumbName) {
  const sb = getSupabase();
  const { error } = await sb.storage.from(VIDEO_BUCKET).upload(thumbName, blob, {
    cacheControl: "31536000",
    upsert: true,
    contentType: "image/webp"
  });
  if (error) throw error;
  return getPublicVideoUrl(thumbName);
}

function generateVideoThumbnail(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.style.display = "none";
    document.body.appendChild(video);

    let finished = false;
    let timeoutId = null;

    function cleanup() {
      if (timeoutId) clearTimeout(timeoutId);
      try { URL.revokeObjectURL(objectUrl); } catch (e) {}
      if (video.parentNode) video.parentNode.removeChild(video);
    }

    function fail(message) {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error(message));
    }

    function drawFrame() {
      if (finished) return;
      try {
        const vw = Number(video.videoWidth) || 640;
        const vh = Number(video.videoHeight) || 360;
        const scale = Math.min(1, 640 / Math.max(vw, vh));
        const width = Math.max(1, Math.round(vw * scale));
        const height = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          fail("No se pudo preparar el lienzo de la miniatura.");
          return;
        }
        ctx.drawImage(video, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if (finished) return;
          if (!blob) {
            fail("No se pudo generar la miniatura en WebP.");
            return;
          }
          finished = true;
          cleanup();
          resolve(blob);
        }, "image/webp", 0.8);
      } catch (e) {
        fail("No se pudo generar la miniatura del video.");
      }
    }

    timeoutId = setTimeout(() => {
      fail("El video tardÃ³ demasiado en cargar para generar la miniatura.");
    }, 20000);

    video.addEventListener("error", () => {
      fail("No se pudo cargar el video para generar la miniatura.");
    }, { once: true });

    video.addEventListener("loadeddata", () => {
      if (finished) return;
      const duration = Number(video.duration);
      if (isFinite(duration) && duration > 1) {
        try { video.currentTime = 1; } catch (e) { drawFrame(); }
      } else {
        drawFrame();
      }
    }, { once: true });

    video.addEventListener("seeked", drawFrame, { once: true });

    video.src = objectUrl;
    video.load();
  });
}

async function ensureVideoIndex() {
  if (state.videoIndexLoaded) return;
  try {
    const { data, error } = await getSupabase()
      .from("videos_uso")
      .select(VIDEO_SELECT)
      .order("titulo", { ascending: true });
    if (error) throw error;
    state.videos = Array.isArray(data) ? data : [];
    state.videoIndexLoaded = true;
  } catch (error) {
    /* se reintenta al abrir la pestaÃ±a Videos */
  }
}

async function loadVideos() {
  if (state.videoLoading) return;
  state.videoLoading = true;
  showBox("vidLoadingBox", true);
  showBox("vidErrorBox", false);
  showBox("vidEmptyBox", false);
  showBox("vidTableWrap", false);
  const mobile = document.getElementById("vidMobileCards");
  if (mobile) mobile.textContent = "";

  try {
    const { data, error } = await getSupabase()
      .from("videos_uso")
      .select(VIDEO_SELECT)
      .order("titulo", { ascending: true });

    if (error) throw error;

    state.videos = Array.isArray(data) ? data : [];
    state.videoIndexLoaded = true;
    state.videoLoadingOnce = true;
    state.videoLoading = false;
    renderVideos();
  } catch (error) {
    showBox("vidLoadingBox", false);
    showBox("vidErrorBox", true);
    const msg = document.getElementById("vidErrorMessage");
    if (msg) msg.textContent = translateError(error, "Error al consultar videos");
  } finally {
    state.videoLoading = false;
  }
}

function videoStatusBadge(video) {
  return video && video.activo
    ? { className: "badge visible", label: "Visible" }
    : { className: "badge oculto", label: "Oculto" };
}

function makeVideoActionButtons(video) {
  const wrap = document.createElement("span");
  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "btn-row-action";
  editBtn.setAttribute("data-action", "video-edit");
  editBtn.setAttribute("data-id", String(video.id_video));
  editBtn.textContent = "Editar";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "btn-row-action warn";
  toggleBtn.setAttribute("data-action", "video-toggle");
  toggleBtn.setAttribute("data-id", String(video.id_video));
  toggleBtn.textContent = video.activo ? "Ocultar" : "Mostrar";

  wrap.appendChild(editBtn);
  wrap.appendChild(toggleBtn);
  return wrap;
}

function makeVideoThumb(video, className) {
  const wrap = document.createElement("div");
  if (video.miniatura_url) {
    const img = document.createElement("img");
    img.className = className || "cell-img";
    img.src = String(video.miniatura_url);
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => {
      img.style.visibility = "hidden";
    }, { once: true });
    wrap.appendChild(img);
  } else {
    const empty = document.createElement("div");
    empty.className = className || "cell-img";
    empty.textContent = "Sin miniatura";
    wrap.appendChild(empty);
  }
  return wrap;
}

function renderVideos() {
  showBox("vidLoadingBox", false);
  if (state.videoLoading) return;

  const list = state.videos || [];

  if (!list.length) {
    showBox("vidErrorBox", false);
    showBox("vidTableWrap", false);
    const mobile = document.getElementById("vidMobileCards");
    if (mobile) mobile.textContent = "";
    showBox("vidEmptyBox", true);
    return;
  }

  showBox("vidEmptyBox", false);
  renderVideosTable(list);
  renderVideosMobile(list);
}

function renderVideosTable(list) {
  const body = document.getElementById("vidTableBody");
  if (!body) return;
  body.textContent = "";

  list.forEach((video) => {
    const tr = document.createElement("tr");
    if (!video.activo) tr.className = "is-hidden";

    const tdThumb = document.createElement("td");
    tdThumb.appendChild(makeVideoThumb(video, "cell-img"));

    const tdTitle = document.createElement("td");
    const title = document.createElement("strong");
    title.textContent = String(video.titulo || "Sin tÃ­tulo");
    tdTitle.appendChild(title);

    const tdDesc = document.createElement("td");
    tdDesc.className = "cell-comment";
    tdDesc.textContent = String(video.descripcion || "â€”");

    const tdFile = document.createElement("td");
    const archivo = String(video.archivo || "").trim();
    const archivoLine = document.createElement("div");
    archivoLine.textContent = archivo || "Enlace externo";
    tdFile.appendChild(archivoLine);
    const weight = getVideoWeight(archivo);
    const weightLine = document.createElement("small");
    weightLine.style.color = "#6B7280";
    weightLine.textContent = weight ? formatBytes(weight) : "Peso no registrado";
    tdFile.appendChild(weightLine);

    const tdState = document.createElement("td");
    const st = videoStatusBadge(video);
    const badge = document.createElement("span");
    badge.className = st.className;
    badge.textContent = st.label;
    tdState.appendChild(badge);

    const tdActions = document.createElement("td");
    tdActions.className = "cell-actions";
    tdActions.appendChild(makeVideoActionButtons(video));

    tr.appendChild(tdThumb);
    tr.appendChild(tdTitle);
    tr.appendChild(tdDesc);
    tr.appendChild(tdFile);
    tr.appendChild(tdState);
    tr.appendChild(tdActions);
    body.appendChild(tr);
  });

  showBox("vidTableWrap", true);
}

function renderVideosMobile(list) {
  const cont = document.getElementById("vidMobileCards");
  if (!cont) return;
  cont.textContent = "";

  list.forEach((video) => {
    const card = document.createElement("div");
    card.className = "m-card";
    if (!video.activo) card.style.opacity = "0.7";

    card.appendChild(makeVideoThumb(video, "m-card-img"));

    const body = document.createElement("div");
    body.className = "m-card-body";

    const top = document.createElement("div");
    top.className = "m-card-top";
    const name = document.createElement("div");
    name.className = "m-card-name";
    name.textContent = String(video.titulo || "Sin tÃ­tulo");
    const st = videoStatusBadge(video);
    const badge = document.createElement("span");
    badge.className = st.className;
    badge.textContent = st.label;
    top.appendChild(name);
    top.appendChild(badge);

    const meta = document.createElement("div");
    meta.className = "m-card-meta";
    const archivo = String(video.archivo || "").trim();
    const weight = getVideoWeight(archivo);
    const fileSpan = document.createElement("span");
    fileSpan.textContent = archivo || "Enlace externo";
    const weightSpan = document.createElement("span");
    weightSpan.textContent = weight ? formatBytes(weight) : "Peso no registrado";
    meta.appendChild(fileSpan);
    meta.appendChild(weightSpan);

    const desc = document.createElement("p");
    desc.className = "m-card-comment";
    desc.textContent = String(video.descripcion || "â€”");

    const actions = document.createElement("div");
    actions.className = "m-card-actions";
    actions.appendChild(makeVideoActionButtons(video));

    body.appendChild(top);
    body.appendChild(meta);
    body.appendChild(desc);
    body.appendChild(actions);
    card.appendChild(body);
    cont.appendChild(card);
  });
}

function openVideoModal(video) {
  state.editingVideoId = video ? video.id_video : null;

  const title = document.getElementById("vidModalTitle");
  if (title) title.textContent = video ? "Editar video" : "Agregar video";

  const errorBox = document.getElementById("vidModalError");
  if (errorBox) {
    errorBox.classList.remove("visible");
    errorBox.textContent = "";
  }

  const titulo = document.getElementById("vidTitulo");
  const descripcion = document.getElementById("vidDescripcion");
  const enlace = document.getElementById("vidEnlace");
  const activo = document.getElementById("vidActivo");
  const fileInput = document.getElementById("vidFile");
  const preview = document.getElementById("vidPreviewThumb");
  const info = document.getElementById("vidArchivoInfo");

  if (titulo) titulo.value = video ? String(video.titulo || "") : "";
  if (descripcion) descripcion.value = video ? String(video.descripcion || "") : "";
  if (activo) activo.checked = video ? video.activo !== false : true;
  if (fileInput) fileInput.value = "";

  const videoUrl = video ? String(video.video_url || "") : "";
  if (enlace) enlace.value = video && !isMp4Name(videoUrl) ? videoUrl : "";

  if (preview) {
    if (video && video.miniatura_url) {
      preview.src = String(video.miniatura_url);
      preview.style.display = "block";
    } else {
      preview.src = "";
      preview.style.display = "none";
    }
  }

  if (info) {
    info.className = "import-hint";
    const archivo = video ? String(video.archivo || "").trim() : "";
    const weight = getVideoWeight(archivo);
    if (archivo) {
      info.textContent = "Archivo actual: " + archivo + (weight ? " Â· " + formatBytes(weight) : "");
    } else if (video && videoUrl) {
      info.textContent = "Este video usa un enlace externo.";
    } else {
      info.textContent = "";
    }
  }

  const modal = document.getElementById("videoModal");
  if (modal) modal.classList.add("active");
}

function closeVideoModal() {
  const modal = document.getElementById("videoModal");
  if (modal) modal.classList.remove("active");
  const form = document.getElementById("videoForm");
  if (form) form.reset();
  const activo = document.getElementById("vidActivo");
  if (activo) activo.checked = true;
  const preview = document.getElementById("vidPreviewThumb");
  if (preview) {
    preview.src = "";
    preview.style.display = "none";
  }
  const info = document.getElementById("vidArchivoInfo");
  if (info) info.textContent = "";
  state.editingVideoId = null;
}

async function handleVideoSubmit(event) {
  event.preventDefault();

  const errorBox = document.getElementById("vidModalError");
  if (errorBox) {
    errorBox.classList.remove("visible");
    errorBox.textContent = "";
  }

  const titulo = (document.getElementById("vidTitulo")?.value || "").trim();
  const descripcion = (document.getElementById("vidDescripcion")?.value || "").trim();
  const enlace = (document.getElementById("vidEnlace")?.value || "").trim();
  const activo = !!document.getElementById("vidActivo")?.checked;
  const fileInput = document.getElementById("vidFile");
  const file = fileInput && fileInput.files ? fileInput.files[0] : null;
  const editing = state.editingVideoId !== null;
  const current = editing
    ? state.videos.find((v) => String(v.id_video) === String(state.editingVideoId))
    : null;

  function showError(message) {
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.classList.add("visible");
    }
  }

  if (!titulo) {
    showError("El tÃ­tulo es obligatorio.");
    return;
  }

  if (file) {
    if (!isMp4File(file)) {
      showError("Solo se permiten archivos MP4.");
      return;
    }
    if (file.size > VIDEO_MAX_BYTES) {
      showError("Comprime el video: mÃ¡ximo 12 MB");
      return;
    }
  } else if (enlace) {
    if (!/^https?:\/\//i.test(enlace)) {
      showError("Ingresa un enlace vÃ¡lido que empiece por http:// o https://.");
      return;
    }
  } else if (!editing || !current || !current.video_url) {
    showError("Selecciona un archivo MP4 o un enlace.");
    return;
  }

  const btn = document.getElementById("vidSubmitBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Guardando...";
  }

  try {
    const sb = getSupabase();
    const payload = {
      titulo: titulo,
      descripcion: descripcion || null,
      activo: activo
    };

    if (file) {
      const cleanName = cleanVideoFileName(file.name);
      const thumbBlob = await generateVideoThumbnail(file);
      const videoUrl = await uploadVideoToBucket(file, cleanName);
      const thumbName = thumbnailFileName(cleanName);
      const thumbUrl = await uploadThumbToBucket(thumbBlob, thumbName);

      payload.archivo = file.name;
      payload.video_url = videoUrl;
      payload.miniatura_url = thumbUrl;
      setVideoWeight(cleanName, file.size);
    } else if (enlace) {
      const currentUrl = current ? String(current.video_url || "").trim() : "";
      if (!current || enlace !== currentUrl) {
        payload.archivo = null;
        payload.video_url = enlace;
        payload.miniatura_url = null;
      }
    }

    if (editing) {
      const { error } = await sb
        .from("videos_uso")
        .update(payload)
        .eq("id_video", state.editingVideoId)
        .select("id_video")
        .single();
      if (error) throw error;
    } else if (payload.archivo) {
      const { error } = await sb
        .from("videos_uso")
        .upsert(payload, { onConflict: "archivo" })
        .select("id_video")
        .single();
      if (error) throw error;
    } else {
      const { error } = await sb
        .from("videos_uso")
        .insert(payload)
        .select("id_video")
        .single();
      if (error) throw error;
    }

    closeVideoModal();
    showToast("Video guardado correctamente.", "success");
    state.videoIndexLoaded = false;
    state.videoLoadingOnce = false;
    await loadVideos();
  } catch (error) {
    const msg = translateError(error, "No se pudo guardar el video");
    showError(msg);
    showToast(msg, "error", "Error al guardar");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Guardar video";
    }
  }
}

async function toggleVideoActivo(idVideo) {
  const video = state.videos.find((v) => String(v.id_video) === String(idVideo));
  if (!video) return;
  const nuevoValor = !video.activo;

  try {
    const { data, error } = await getSupabase()
      .from("videos_uso")
      .update({ activo: nuevoValor })
      .eq("id_video", idVideo)
      .select("id_video, activo")
      .single();

    if (error) throw error;

    video.activo = data ? data.activo : nuevoValor;
    renderVideos();
    showToast(
      nuevoValor
        ? "El video volviÃ³ a ser visible en la pÃ¡gina pÃºblica."
        : "El video se ocultÃ³ de la pÃ¡gina pÃºblica (no se eliminÃ³).",
      "success"
    );
  } catch (error) {
    showToast(translateError(error, "No se pudo cambiar el estado del video"), "error", "Error");
  }
}

/* ---------- importaciÃ³n desde Excel ---------- */

async function handleVideoExcelFile(file) {
  if (!file) return;
  const summary = document.getElementById("videoImportSummary");
  const report = document.getElementById("videoImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  if (!/\.xlsx$/i.test(file.name)) {
    videoImportState.excelRows = [];
    videoImportState.excelFileName = "";
    if (summary) summary.textContent = "Selecciona un archivo .xlsx.";
    renderVideoImportList([]);
    return;
  }

  try {
    await parseVideoExcel(file);
    const label = document.getElementById("videoExcelFileName");
    if (label) label.textContent = file.name;
    await buildVideoImportPreview();
  } catch (error) {
    videoImportState.excelRows = [];
    videoImportState.excelFileName = "";
    const label = document.getElementById("videoExcelFileName");
    if (label) label.textContent = "Archivo .xlsx";
    if (summary) summary.textContent = error.message || "No se pudo leer el Excel.";
    renderVideoImportList([]);
    showToast(error.message || "No se pudo leer el Excel.", "error", "Excel no vÃ¡lido");
  }
}

async function parseVideoExcel(file) {
  if (typeof ExcelJS === "undefined") {
    throw new Error("ExcelJS no estÃ¡ cargado.");
  }

  const workbook = new ExcelJS.Workbook();
  const buffer = await file.arrayBuffer();
  await workbook.xlsx.load(buffer);

  const worksheet =
    workbook.worksheets.find((ws) => normalizeTextKey(ws.name) === "videos") ||
    workbook.getWorksheet("videos");

  if (!worksheet) {
    throw new Error('El Excel debe tener una hoja llamada "videos".');
  }

  const headers = {};
  worksheet.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[normalizeTextKey(cell.text)] = colNumber;
  });

  ["titulo", "descripcion", "archivo", "activo"].forEach((key) => {
    if (!headers[key]) {
      throw new Error('Falta la columna "' + key + '" en la hoja "videos".');
    }
  });

  const rows = [];
  for (let r = 2; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    function valueOf(key) {
      return String(row.getCell(headers[key]).text || "").trim();
    }

    const titulo = valueOf("titulo");
    const descripcion = valueOf("descripcion");
    const archivo = valueOf("archivo");
    const activo = valueOf("activo");

    if (!titulo && !descripcion && !archivo && !activo) continue;

    rows.push({
      numero: r,
      titulo: titulo,
      descripcion: descripcion,
      archivo: archivo,
      activoRaw: activo
    });
  }

  videoImportState.excelRows = rows;
  videoImportState.excelFileName = file.name;
}

function handleVideoMp4Files(fileList) {
  const incoming = Array.from(fileList || []).filter(Boolean);
  if (!incoming.length) return;

  const map = new Map();
  videoImportState.files.forEach((file) => map.set(videoMatchKey(file.name), file));
  incoming.forEach((file) => map.set(videoMatchKey(file.name), file));
  videoImportState.files = Array.from(map.values());

  const label = document.getElementById("videoMp4FileName");
  if (label) label.textContent = videoImportState.files.length + " video(s) cargado(s)";

  buildVideoImportPreview();
}

async function buildVideoImportPreview() {
  await ensureVideoIndex();

  const summary = document.getElementById("videoImportSummary");
  const confirmBtn = document.getElementById("videoImportConfirmBtn");
  const rows = videoImportState.excelRows;

  if (!rows.length) {
    videoImportState.items = [];
    if (summary) summary.textContent = "Selecciona el Excel y arrastra los MP4 para ver la vista previa.";
    if (confirmBtn) confirmBtn.disabled = true;
    renderVideoImportList([]);
    return;
  }

  const fileMap = new Map();
  videoImportState.files.forEach((file) => fileMap.set(videoMatchKey(file.name), file));

  const existingMap = new Map();
  state.videos.forEach((video) => {
    const key = videoFileKey(video.archivo);
    if (key) existingMap.set(key, video);
  });

  const seen = new Set();
  const items = rows.map((row) => {
    const errors = [];
    const warnings = [];
    const titulo = String(row.titulo || "").trim();
    const descripcion = String(row.descripcion || "").trim();
    const archivoRaw = String(row.archivo || "").trim();

    if (!titulo) errors.push("El tÃ­tulo es obligatorio.");
    if (!archivoRaw) {
      errors.push("Falta el nombre del archivo MP4.");
    } else if (!isMp4Name(archivoRaw)) {
      errors.push("El archivo debe ser MP4 (por ejemplo, lampina.mp4).");
    }

    const cleanName = archivoRaw ? cleanVideoFileName(archivoRaw) : "";
    const matchKey = archivoRaw ? videoMatchKey(archivoRaw) : "";
    if (cleanName) {
      if (seen.has(cleanName)) errors.push("Archivo repetido en el Excel.");
      seen.add(cleanName);
    }

    const file = matchKey ? fileMap.get(matchKey) : null;
    if (archivoRaw && !file) {
      errors.push("No se encontrÃ³ el archivo " + archivoRaw + ".");
    }

    if (file) {
      if (!isMp4File(file)) {
        errors.push("Solo se permiten archivos MP4.");
      }
      if (file.size > VIDEO_MAX_BYTES) {
        errors.push("Comprime el video: mÃ¡ximo 12 MB");
      } else if (file.size > VIDEO_WARN_BYTES) {
        warnings.push("Pesa mÃ¡s de 6 MB. Si la pÃ¡gina carga lenta, comprÃ­melo.");
      }
    }

    const activoKey = normalizeTextKey(row.activoRaw);
    let activo = true;
    if (activoKey === "si") {
      activo = true;
    } else if (activoKey === "no") {
      activo = false;
    } else {
      errors.push("La columna activo debe ser SI o NO.");
    }

    const existing = cleanName ? existingMap.get(cleanName) : null;
    const exists = !!existing;

    return {
      numero: row.numero,
      titulo: titulo,
      descripcion: descripcion,
      archivo: archivoRaw,
      cleanName: cleanName,
      file: file,
      existing: existing,
      errors: errors,
      warnings: warnings,
      activo: activo,
      type: exists ? "update" : "new",
      weight: file ? file.size : null
    };
  });

  videoImportState.items = items;

  const nuevos = items.filter((item) => item.type === "new" && !item.errors.length).length;
  const actualizan = items.filter((item) => item.type === "update" && !item.errors.length).length;
  const conErrores = items.filter((item) => item.errors.length > 0).length;

  if (summary) {
    summary.textContent = nuevos + " nuevos, " + actualizan + " se actualizan, " + conErrores + " con errores";
  }

  renderVideoImportList(items);

  if (confirmBtn) {
    confirmBtn.disabled = videoImportState.running || items.filter((item) => !item.errors.length).length === 0;
  }
}

function renderVideoImportList(items) {
  const cont = document.getElementById("videoImportList");
  if (!cont) return;
  cont.textContent = "";

  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "import-item " + (item.errors.length ? "is-error" : item.type === "update" ? "is-update" : "is-new");

    const head = document.createElement("div");
    head.className = "import-item-head";

    const title = document.createElement("div");
    title.className = "import-item-title";
    title.textContent = item.titulo || ("Fila " + item.numero);
    head.appendChild(title);

    const badge = document.createElement("span");
    badge.className = "import-badge " + (item.errors.length ? "error" : item.type === "update" ? "update" : "new");
    badge.textContent = item.errors.length ? "Error" : item.type === "update" ? "Se actualiza" : "Nuevo";
    head.appendChild(badge);

    const meta = document.createElement("div");
    meta.className = "import-item-meta";
    const fileText = document.createElement("span");
    fileText.textContent = item.archivo || "Sin archivo";
    const weightText = document.createElement("span");
    weightText.textContent = item.weight !== null ? formatBytes(item.weight) : "Peso desconocido";
    meta.appendChild(fileText);
    meta.appendChild(weightText);
    if (item.cleanName && item.cleanName !== String(item.archivo || "").trim()) {
      const cleanText = document.createElement("span");
      cleanText.textContent = "Se subirÃ¡ a Storage como " + item.cleanName;
      meta.appendChild(cleanText);
    }

    card.appendChild(head);
    card.appendChild(meta);

    item.warnings.forEach((warning) => {
      const p = document.createElement("p");
      p.className = "import-warning";
      p.textContent = warning;
      card.appendChild(p);
    });

    item.errors.forEach((error) => {
      const p = document.createElement("p");
      p.className = "import-error";
      p.textContent = error;
      card.appendChild(p);
    });

    cont.appendChild(card);
  });
}

function downloadVideoTemplate() {
  if (typeof ExcelJS === "undefined") {
    showToast("ExcelJS no estÃ¡ cargado.", "error", "Error");
    return;
  }

  try {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("videos");

    worksheet.columns = [
      { header: "titulo", key: "titulo", width: 34 },
      { header: "descripcion", key: "descripcion", width: 52 },
      { header: "archivo", key: "archivo", width: 28 },
      { header: "activo", key: "activo", width: 12 }
    ];

    worksheet.addRow({
      titulo: "Labial mate",
      descripcion: "AplicaciÃ³n paso a paso",
      archivo: "lampina.mp4",
      activo: "SI"
    });

    const headerRow = worksheet.getRow(1);
    headerRow.font = { bold: true };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFCEAFB" } };

    workbook.xlsx.writeBuffer().then((buffer) => {
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "plantilla_videos.xlsx";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }).catch((error) => {
      showToast(error.message || "No se pudo generar la plantilla.", "error", "Error");
    });
  } catch (error) {
    showToast(error.message || "No se pudo generar la plantilla.", "error", "Error");
  }
}

function setVideoImportProgress(current, total, text) {
  const wrap = document.getElementById("videoImportProgressWrap");
  const bar = document.getElementById("videoImportProgressBar");
  const label = document.getElementById("videoImportProgressText");
  if (wrap) wrap.hidden = false;
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : 0;
  if (bar) bar.style.width = pct + "%";
  if (label) label.textContent = text || (pct + "%");
}

function showVideoImportReport(success, failures, total) {
  const report = document.getElementById("videoImportReport");
  if (!report) return;
  report.textContent = "";

  if (!failures.length) {
    report.className = "import-report is-success";
    report.textContent = "Listo: " + success + " de " + total + " video(s) importado(s) correctamente.";
    return;
  }

  report.className = "import-report is-error";
  const title = document.createElement("p");
  title.className = "import-report-title";
  title.textContent = "Se importaron " + success + " de " + total + " videos. Errores:";
  report.appendChild(title);

  const list = document.createElement("ul");
  failures.forEach((failure) => {
    const li = document.createElement("li");
    li.textContent = failure.archivo + ": " + failure.message;
    list.appendChild(li);
  });
  report.appendChild(list);
}

async function importVideosFromExcel() {
  if (videoImportState.running) return;

  const validItems = videoImportState.items.filter((item) => !item.errors.length);
  if (!validItems.length) {
    showToast("No hay videos vÃ¡lidos para importar.", "error", "ImportaciÃ³n");
    return;
  }

  videoImportState.running = true;
  const confirmBtn = document.getElementById("videoImportConfirmBtn");
  const clearBtn = document.getElementById("videoImportClearBtn");
  if (confirmBtn) confirmBtn.disabled = true;
  if (clearBtn) clearBtn.disabled = true;

  const total = validItems.length;
  let success = 0;
  const failures = [];

  setVideoImportProgress(0, total, "Preparando importaciÃ³n...");

  for (let index = 0; index < validItems.length; index++) {
    const item = validItems[index];
    const label = item.titulo || item.cleanName;
    setVideoImportProgress(index, total, "Procesando " + (index + 1) + " de " + total + ": " + label);

    try {
      const thumbBlob = await generateVideoThumbnail(item.file);
      const videoUrl = await uploadVideoToBucket(item.file, item.cleanName);
      const thumbName = thumbnailFileName(item.cleanName);
      const thumbUrl = await uploadThumbToBucket(thumbBlob, thumbName);

      const payload = {
        archivo: item.archivo,
        video_url: videoUrl,
        miniatura_url: thumbUrl,
        titulo: item.titulo,
        descripcion: item.descripcion || null,
        activo: item.activo
      };

      const existing = item.existing;
      const { error } = existing && existing.id_video !== null && existing.id_video !== undefined
        ? await getSupabase()
          .from("videos_uso")
          .update(payload)
          .eq("id_video", existing.id_video)
          .select("id_video")
          .single()
        : await getSupabase()
          .from("videos_uso")
          .upsert(payload, { onConflict: "archivo" })
          .select("id_video")
          .single();

      if (error) throw error;

      setVideoWeight(item.cleanName, item.file.size);
      success++;
    } catch (error) {
      failures.push({
        archivo: item.archivo || (item.file && item.file.name) || item.cleanName || "Sin archivo",
        message: supabaseErrorMessage(error, "No se pudo importar")
      });
    }

    setVideoImportProgress(index + 1, total, (index + 1) + " de " + total + " procesados");
  }

  videoImportState.running = false;
  if (clearBtn) clearBtn.disabled = false;

  state.videoIndexLoaded = false;
  state.videoLoadingOnce = false;
  try {
    await loadVideos();
  } catch (e) {
    /* el informe igual se muestra */
  }

  await buildVideoImportPreview();
  showVideoImportReport(success, failures, total);

  if (failures.length) {
    showToast("ImportaciÃ³n terminada con " + failures.length + " error(es).", "error", "Importar videos");
  } else {
    showToast("Videos importados correctamente.", "success");
  }
}

function resetVideoImport() {
  videoImportState.excelRows = [];
  videoImportState.excelFileName = "";
  videoImportState.files = [];
  videoImportState.items = [];
  videoImportState.running = false;

  const excelInput = document.getElementById("videoExcelInput");
  const mp4Input = document.getElementById("videoMp4Input");
  if (excelInput) excelInput.value = "";
  if (mp4Input) mp4Input.value = "";

  const excelLabel = document.getElementById("videoExcelFileName");
  const mp4Label = document.getElementById("videoMp4FileName");
  if (excelLabel) excelLabel.textContent = "Archivo .xlsx";
  if (mp4Label) mp4Label.textContent = "Puedes seleccionar varios videos";

  const summary = document.getElementById("videoImportSummary");
  if (summary) summary.textContent = "";
  renderVideoImportList([]);

  const report = document.getElementById("videoImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  const progress = document.getElementById("videoImportProgressWrap");
  if (progress) progress.hidden = true;
  const bar = document.getElementById("videoImportProgressBar");
  if (bar) bar.style.width = "0%";
  const progressText = document.getElementById("videoImportProgressText");
  if (progressText) progressText.textContent = "";

  const confirmBtn = document.getElementById("videoImportConfirmBtn");
  if (confirmBtn) confirmBtn.disabled = true;
}

function bindVideoEvents() {
  const newBtn = document.getElementById("newVideoBtn");
  if (newBtn) newBtn.addEventListener("click", () => openVideoModal(null));

  const form = document.getElementById("videoForm");
  if (form) form.addEventListener("submit", handleVideoSubmit);

  const retryBtn = document.getElementById("vidRetryBtn");
  if (retryBtn) retryBtn.addEventListener("click", loadVideos);

  const fileInput = document.getElementById("vidFile");
  if (fileInput) {
    fileInput.addEventListener("change", () => {
      const info = document.getElementById("vidArchivoInfo");
      const file = fileInput.files ? fileInput.files[0] : null;
      if (!info || !file) return;
      if (!isMp4File(file)) {
        info.className = "import-hint is-error";
        info.textContent = "Solo se permiten archivos MP4.";
        return;
      }
      if (file.size > VIDEO_MAX_BYTES) {
        info.className = "import-hint is-error";
        info.textContent = file.name + " Â· " + formatBytes(file.size) + " Â· Comprime el video: mÃ¡ximo 12 MB";
        return;
      }
      info.className = "import-hint" + (file.size > VIDEO_WARN_BYTES ? " is-warning" : "");
      info.textContent = file.name + " Â· " + formatBytes(file.size) +
        (file.size > VIDEO_WARN_BYTES ? " Â· Pesa mÃ¡s de 6 MB, recomendamos comprimirlo." : "");
    });
  }

  ["vidTableBody", "vidMobileCards"].forEach((id) => {
    const container = document.getElementById(id);
    if (!container) return;
    container.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const action = button.getAttribute("data-action");
      const idValue = button.getAttribute("data-id");

      if (action === "video-edit") {
        const video = state.videos.find((v) => String(v.id_video) === String(idValue));
        if (video) openVideoModal(video);
      } else if (action === "video-toggle") {
        toggleVideoActivo(idValue);
      }
    });
  });

  const templateBtn = document.getElementById("downloadVideoTemplateBtn");
  if (templateBtn) templateBtn.addEventListener("click", downloadVideoTemplate);

  const excelInput = document.getElementById("videoExcelInput");
  if (excelInput) {
    excelInput.addEventListener("change", () => {
      const file = excelInput.files ? excelInput.files[0] : null;
      if (file) handleVideoExcelFile(file);
    });
  }

  const mp4Input = document.getElementById("videoMp4Input");
  if (mp4Input) {
    mp4Input.addEventListener("change", () => {
      handleVideoMp4Files(mp4Input.files);
    });
  }

  const excelDrop = document.getElementById("videoExcelDrop");
  const mp4Drop = document.getElementById("videoMp4Drop");

  function bindDrop(dropZone, callback) {
    if (!dropZone) return;
    ["dragenter", "dragover"].forEach((eventName) => {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.add("is-dragging");
      });
    });
    ["dragleave", "dragend"].forEach((eventName) => {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.remove("is-dragging");
      });
    });
    dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      dropZone.classList.remove("is-dragging");
      callback(event.dataTransfer ? event.dataTransfer.files : null);
    });
  }

  bindDrop(excelDrop, (files) => {
    const file = files && files[0] ? files[0] : null;
    if (file) handleVideoExcelFile(file);
  });

  bindDrop(mp4Drop, (files) => {
    handleVideoMp4Files(files);
  });

  const confirmBtn = document.getElementById("videoImportConfirmBtn");
  if (confirmBtn) confirmBtn.addEventListener("click", importVideosFromExcel);

  const clearBtn = document.getElementById("videoImportClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", resetVideoImport);

  const goProductos = document.getElementById("goProductosBtn");
  if (goProductos) goProductos.addEventListener("click", () => switchView("productos"));
}

/* =========================================================
   IMPORTAR PRODUCTOS E IMÃGENES
   ========================================================= */

const PRODUCT_BUCKET = "Img_Producto";
const PRODUCT_EXCEL_MAX_BYTES = 10 * 1024 * 1024;
const PRODUCT_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
const PRODUCT_MAX_ROWS = 5000;
const PRODUCT_UPSERT_BATCH = 200;
const PRODUCT_REFERENCE_BATCH = 100;
const PRODUCT_IMAGE_MAX_SIDE = 900;
const PRODUCT_IMAGE_QUALITY = 0.78;
const PRODUCT_PROVIDER_KEY = "auraeProductProviderField";

const PRODUCT_IMPORT_COLUMNS = [
  "referencia",
  "nombre",
  "descripcion",
  "precio",
  "categoria",
  "proveedor",
  "tonos",
  "stock",
  "en_oferta",
  "precio_oferta",
  "precio_proveedor",
  "activo"
];

const PRODUCT_VERIFY_SELECT =
  "referencia, nombre, precio, activo, en_oferta, precio_oferta, imagen_url," +
  " inventario ( cantidad_disponible )";

const PRODUCT_IMPORT_SELECT =
  "id_producto, referencia, nombre, descripcion, categoria, precio, activo, en_oferta, precio_oferta, tonos, imagen_url," +
  " inventario ( cantidad_disponible )";

const EXPORT_PRODUCTOS_SELECT =
  "id_producto, referencia, nombre, descripcion, precio, categoria, tonos, activo, en_oferta, precio_oferta," +
  " pedidos_clientes, proveedores ( nombre ), inventario ( cantidad_disponible )";

const EXPORT_PRODUCT_WIDTHS = [14, 34, 70, 13, 20, 26, 48, 9, 13, 17, 19, 9];

const EXPORT_PRICE_FORMAT = '"$" #,##0';

const productImportState = {
  excelRows: [],
  excelFileName: "",
  images: [],
  imageErrors: [],
  items: [],
  running: false,
  lastReportRows: []
};

let productProviderFieldCache = null;

function productReferenceKey(valor) {
  return normalizeTextKey(valor).replace(/\s+/g, "");
}

function productImageKey(name) {
  const base = String(name || "")
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, "");
  return importCompareKey(base);
}

function cleanProductStorageName(referencia) {
  let base = String(referencia || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .toLowerCase();

  if (!base) base = "producto";
  return base.slice(0, 120) + ".webp";
}

function isProductImageName(name) {
  return /\.(png|jpe?g|webp)$/i.test(String(name || "").trim());
}

function isProductImageFile(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  return ["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(type) || isProductImageName(file.name);
}

function productUnwrapCellValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || "").join("");
    }
    if (value.result !== undefined && value.result !== null) return value.result;
    if (value.text !== undefined && value.text !== null) return value.text;
  }
  return value;
}

function productCellText(cell) {
  if (!cell) return "";
  const value = productUnwrapCellValue(cell.value);
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function wrapRichTextPart(text, bold, italic) {
  if (!text || (!bold && !italic)) return text;

  const start = (bold ? "*" : "") + (italic ? "_" : "");
  const end = (italic ? "_" : "") + (bold ? "*" : "");

  return text
    .split("\n")
    .map((line) => {
      const leading = (line.match(/^\s*/) || [""])[0];
      const trailing = (line.match(/\s*$/) || [""])[0];
      let content = line.slice(leading.length);
      content = content.slice(0, Math.max(0, content.length - trailing.length));
      if (!content) return line;
      return leading + start + content + end + trailing;
    })
    .join("\n");
}

function celdaAMarca(cell) {
  if (!cell) return "";

  const value = cell.value;
  if (value && typeof value === "object" && Array.isArray(value.richText)) {
    return value.richText
      .map((part) => {
        const text = part && part.text !== null && part.text !== undefined
          ? String(part.text).replace(/\r\n?/g, "\n")
          : "";
        const font = (part && part.font) || {};
        return wrapRichTextPart(text, !!font.bold, !!font.italic);
      })
      .join("");
  }

  const raw = productUnwrapCellValue(value);
  if (raw === null || raw === undefined) return "";
  return String(raw).replace(/\r\n?/g, "\n").trim();
}

function parseProductNumber(value) {
  const raw = productUnwrapCellValue(value);
  if (raw === null || raw === undefined || String(raw).trim() === "") return NaN;
  if (typeof raw === "number") return raw;

  let text = String(raw)
    .trim()
    .replace(/\s+/g, "")
    .replace(/[^0-9.,-]/g, "");
  if (!text) return NaN;

  if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, "");
  } else if (/^-?\d{1,3}(,\d{3})+$/.test(text)) {
    text = text.replace(/,/g, "");
  } else {
    const lastDot = text.lastIndexOf(".");
    const lastComma = text.lastIndexOf(",");
    if (lastDot >= 0 && lastComma >= 0) {
      if (lastComma > lastDot) {
        text = text.replace(/\./g, "").replace(",", ".");
      } else {
        text = text.replace(/,/g, "");
      }
    } else if (lastComma >= 0) {
      const parts = text.split(",");
      if (parts.length === 2 && parts[1].length !== 3) text = text.replace(",", ".");
      else text = text.replace(/,/g, "");
    }
  }

  text = text.replace(/[^0-9.-]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return NaN;
  return Number(text);
}

function parseProductSiNo(value) {
  const key = productReferenceKey(value);
  if (key === "si") return true;
  if (key === "no") return false;
  return null;
}

function parseProductTones(value) {
  const seen = new Set();
  return String(value || "")
    .split("|")
    .map((tono) => tono.trim())
    .filter((tono) => {
      const key = productReferenceKey(tono);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function productProviderId(provider) {
  if (!provider) return null;
  const keys = ["id_proveedor", "proveedor_id", "id"];
  for (const key of keys) {
    if (provider[key] !== null && provider[key] !== undefined) return provider[key];
  }
  return null;
}

function productProviderName(provider) {
  if (!provider) return "";
  return String(provider.nombre || provider.nombre_proveedor || "").trim();
}

async function fetchAllTableRows(table, select, pageSize, order) {
  const sb = getSupabase();
  const size = pageSize || 1000;
  const rows = [];
  let from = 0;

  while (true) {
    let query = sb.from(table).select(select);
    if (order && order.column) {
      query = query.order(order.column, { ascending: order.ascending !== false });
    }
    const { data, error } = await query.range(from, from + size - 1);
    if (error) throw error;
    const chunk = Array.isArray(data) ? data : [];
    rows.push.apply(rows, chunk);
    if (chunk.length < size) break;
    from += size;
  }

  return rows;
}

async function fetchProductRowsByReferences(references, select) {
  const sb = getSupabase();
  const rows = [];
  const list = references.filter(Boolean);

  for (let index = 0; index < list.length; index += PRODUCT_REFERENCE_BATCH) {
    const chunk = list.slice(index, index + PRODUCT_REFERENCE_BATCH);
    const { data, error } = await sb.from("productos").select(select).in("referencia", chunk);
    if (error) throw error;
    if (Array.isArray(data)) rows.push.apply(rows, data);
  }

  return rows;
}

async function getProductProviderField(sb) {
  if (productProviderFieldCache) return productProviderFieldCache;

  try {
    const cached = localStorage.getItem(PRODUCT_PROVIDER_KEY);
    if (cached) {
      productProviderFieldCache = cached;
      return cached;
    }
  } catch (e) {
    /* almacenamiento no disponible */
  }

  let field = "id_proveedor";
  try {
    const { data, error } = await sb.from("productos").select("*").limit(1);
    if (!error && data && data[0]) {
      const found = Object.keys(data[0]).find((key) => /proveedor/i.test(key) && !/nombre/i.test(key));
      if (found) field = found;
    }
  } catch (e) {
    /* se usa el nombre estÃ¡ndar */
  }

  productProviderFieldCache = field;
  try {
    localStorage.setItem(PRODUCT_PROVIDER_KEY, field);
  } catch (e) {
    /* almacenamiento no disponible */
  }
  return field;
}

async function ensureProductProviders(names) {
  const sb = getSupabase();
  const map = new Map();
  const errors = [];
  const desired = [];
  const seen = new Set();

  names.forEach((name) => {
    const clean = String(name || "").trim();
    const key = productReferenceKey(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    desired.push(clean);
  });

  if (!desired.length) return { map, errors };

  let existing = [];
  try {
    existing = await fetchAllTableRows("proveedores", "*", 1000);
  } catch (error) {
    errors.push(translateError(error, "No se pudieron consultar los proveedores"));
    return { map, errors };
  }

  existing.forEach((provider) => {
    const key = productReferenceKey(productProviderName(provider));
    if (key && !map.has(key)) map.set(key, provider);
  });

  const missing = desired.filter((name) => !map.has(productReferenceKey(name)));

  for (let index = 0; index < missing.length; index += 100) {
    const chunk = missing.slice(index, index + 100);
    const { data, error } = await sb
      .from("proveedores")
      .insert(chunk.map((nombre) => ({ nombre })))
      .select("*");

    if (!error) {
      (Array.isArray(data) ? data : []).forEach((provider) => {
        const key = productReferenceKey(productProviderName(provider));
        if (key) map.set(key, provider);
      });
      continue;
    }

    for (const name of chunk) {
      const inserted = await sb.from("proveedores").insert({ nombre: name }).select("*").single();
      if (!inserted.error && inserted.data) {
        map.set(productReferenceKey(name), inserted.data);
        continue;
      }

      const again = await sb.from("proveedores").select("*").eq("nombre", name).limit(1);
      if (!again.error && again.data && again.data[0]) {
        map.set(productReferenceKey(name), again.data[0]);
      } else {
        errors.push(name + ": " + translateError(inserted.error, "No se pudo crear el proveedor"));
      }
    }
  }

  return { map, errors };
}

function decodeProductImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.addEventListener("load", () => {
      URL.revokeObjectURL(url);
      resolve(image);
    });
    image.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer la imagen " + file.name + "."));
    });
    image.src = url;
  });
}

async function buildProductImageBlob(file) {
  const image = await decodeProductImage(file);
  const width = Number(image.naturalWidth || image.width || 0);
  const height = Number(image.naturalHeight || image.height || 0);
  if (!width || !height) throw new Error("La imagen " + file.name + " no tiene dimensiones vÃ¡lidas.");

  const scale = Math.min(1, PRODUCT_IMAGE_MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no pudo procesar la imagen.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const toBlob = (type, quality) =>
    new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality));

  let blob = await toBlob("image/webp", PRODUCT_IMAGE_QUALITY);
  if (!blob || blob.type !== "image/webp") {
    blob = await toBlob("image/jpeg", 0.8);
  }
  if (!blob) throw new Error("No se pudo convertir la imagen " + file.name + ".");
  return blob;
}

async function uploadProductImage(file, referencia) {
  const sb = getSupabase();
  const blob = await buildProductImageBlob(file);
  const storageName = cleanProductStorageName(referencia);
  const { error } = await sb.storage.from(PRODUCT_BUCKET).upload(storageName, blob, {
    upsert: true,
    cacheControl: "31536000",
    contentType: blob.type || "image/webp"
  });
  if (error) throw error;
  return sb.storage.from(PRODUCT_BUCKET).getPublicUrl(storageName).data.publicUrl;
}

async function handleProductExcelFile(file) {
  if (!file || productImportState.running) return;

  const summary = document.getElementById("productImportSummary");
  const report = document.getElementById("productImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  if (!/\.xlsx$/i.test(file.name)) {
    productImportState.excelRows = [];
    productImportState.excelFileName = "";
    if (summary) summary.textContent = "Selecciona un archivo .xlsx.";
    renderProductImportList([], [], []);
    return;
  }

  try {
    await parseProductExcel(file);
    const label = document.getElementById("productExcelFileName");
    if (label) label.textContent = file.name;
    await buildProductImportPreview();
  } catch (error) {
    productImportState.excelRows = [];
    productImportState.excelFileName = "";
    const label = document.getElementById("productExcelFileName");
    if (label) label.textContent = "Archivo .xlsx";
    if (summary) summary.textContent = error.message || "No se pudo leer el Excel.";
    renderProductImportList([], [], productImportState.imageErrors);
    showToast(error.message || "No se pudo leer el Excel.", "error", "Excel no vÃ¡lido");
  }
}

async function parseProductExcel(file) {
  if (typeof ExcelJS === "undefined") throw new Error("ExcelJS no estÃ¡ cargado.");
  if (file.size > PRODUCT_EXCEL_MAX_BYTES) {
    throw new Error("El Excel supera el mÃ¡ximo de 10 MB.");
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());

  const worksheet =
    workbook.worksheets.find((sheet) => normalizeTextKey(sheet.name) === "productos") ||
    workbook.getWorksheet("productos");

  if (!worksheet) throw new Error('El Excel debe tener una hoja llamada "productos".');

  const headers = {};
  worksheet.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[normalizeTextKey(cell.text)] = colNumber;
  });

  const missing = PRODUCT_IMPORT_COLUMNS.filter((key) => !headers[key]);
  if (missing.length) {
    throw new Error("Faltan estas columnas en la hoja productos: " + missing.join(", ") + ".");
  }

  const rows = [];
  const lastRow = worksheet.rowCount;

  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const values = {};
    PRODUCT_IMPORT_COLUMNS.forEach((key) => {
      values[key] = row.getCell(headers[key]).value;
    });

    const texts = {};
    PRODUCT_IMPORT_COLUMNS.forEach((key) => {
      texts[key] = productCellText(row.getCell(headers[key]));
    });

    const hasContent = PRODUCT_IMPORT_COLUMNS.some((key) => texts[key] !== "");
    if (!hasContent) continue;

    const referencia = texts.referencia;
    if (/^EJ-/i.test(referencia)) continue;

    rows.push({
      numero: rowNumber,
      referencia,
      nombre: texts.nombre,
      descripcion: celdaAMarca(row.getCell(headers.descripcion)),
      precioRaw: values.precio,
      categoria: texts.categoria,
      proveedor: texts.proveedor,
      tonosRaw: texts.tonos,
      stockRaw: values.stock,
      enOfertaRaw: texts.en_oferta,
      precioOfertaRaw: values.precio_oferta,
      precioProveedorRaw: values.precio_proveedor,
      activoRaw: texts.activo
    });

    if (rows.length > PRODUCT_MAX_ROWS) {
      throw new Error("El Excel supera el mÃ¡ximo de " + PRODUCT_MAX_ROWS + " productos.");
    }
  }

  productImportState.excelRows = rows;
  productImportState.excelFileName = file.name;
}

async function handleProductImageFiles(fileList) {
  if (productImportState.running) return;
  const incoming = Array.from(fileList || []).filter(Boolean);
  if (!incoming.length) return;

  const map = new Map();
  productImportState.images.forEach((file) => {
    const key = productImageKey(file.name);
    if (key && !map.has(key)) map.set(key, file);
  });

  const rejected = [];
  incoming.forEach((file) => {
    const key = productImageKey(file.name);
    if (!key) {
      rejected.push(file.name + ": el nombre no contiene una referencia vÃ¡lida.");
    } else if (!isProductImageFile(file)) {
      rejected.push(file.name + ": solo se permiten PNG, JPG o WebP.");
    } else if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      rejected.push(file.name + ": supera el mÃ¡ximo de 15 MB.");
    } else {
      map.set(key, file);
    }
  });

  productImportState.images = Array.from(map.values());
  productImportState.imageErrors = rejected;

  const label = document.getElementById("productImageFileName");
  if (label) label.textContent = productImportState.images.length + " imagen(es) cargada(s)";

  if (rejected.length) {
    showToast(rejected.length + " imagen(es) no se cargaron. Revisa el detalle.", "error", "ImÃ¡genes");
  }

  await buildProductImportPreview();
}

async function buildProductImportPreview() {
  const summary = document.getElementById("productImportSummary");
  const confirmBtn = document.getElementById("productImportConfirmBtn");
  const imageHint = document.getElementById("productImportImageHint");
  const rows = productImportState.excelRows;
  const images = productImportState.images;

  if (!rows.length && !images.length) {
    productImportState.items = [];
    if (summary) summary.textContent = "Selecciona el Excel y/o arrastra las imÃ¡genes para ver la vista previa.";
    if (confirmBtn) {
      confirmBtn.textContent = "Importar productos";
      confirmBtn.disabled = true;
    }
    if (imageHint) {
      imageHint.className = "import-hint" + (productImportState.imageErrors.length ? " is-error" : "");
      imageHint.textContent = productImportState.imageErrors.join(" ");
    }
    renderProductImportList([], [], productImportState.imageErrors);
    return;
  }

  let catalog = [];
  try {
    catalog = await fetchAllTableRows("productos", PRODUCT_IMPORT_SELECT, 1000);
  } catch (error) {
    productImportState.items = [];
    if (summary) summary.textContent = translateError(error, "No se pudieron consultar los productos");
    if (confirmBtn) confirmBtn.disabled = true;
    renderProductImportList([], [], productImportState.imageErrors);
    return;
  }

  const fileMap = new Map();
  images.forEach((file) => {
    const key = productImageKey(file.name);
    if (key) fileMap.set(key, file);
  });

  const existingMap = new Map();
  const existingImageMap = new Map();
  catalog.forEach((product) => {
    const key = productReferenceKey(product.referencia);
    if (key) existingMap.set(key, product);
    const matchKey = importCompareKey(product.referencia);
    if (matchKey && !existingImageMap.has(matchKey)) existingImageMap.set(matchKey, product);
  });

  const seen = new Set();
  const items = rows.map((row) => {
    const errors = [];
    const warnings = [];
    const referencia = String(row.referencia || "").trim();
    const nombre = String(row.nombre || "").trim();
    const refKey = productReferenceKey(referencia);
    const matchKey = importCompareKey(referencia);

    if (!referencia) errors.push("La referencia es obligatoria.");
    if (refKey) {
      if (seen.has(refKey)) errors.push("Referencia repetida en el Excel.");
      seen.add(refKey);
    }
    if (!nombre) errors.push("El nombre es obligatorio.");

    const precio = parseProductNumber(row.precioRaw);
    if (!isFinite(precio) || precio < 0) {
      errors.push("El precio debe ser un nÃºmero mayor o igual a 0.");
    }

    const stock = parseProductNumber(row.stockRaw);
    if (!Number.isInteger(stock) || stock < 0) {
      errors.push("El stock debe ser un entero mayor o igual a 0.");
    }

    const enOferta = parseProductSiNo(row.enOfertaRaw);
    if (enOferta === null) errors.push("La columna en_oferta debe ser SI o NO.");

    const precioOferta = parseProductNumber(row.precioOfertaRaw);
    if (enOferta === true) {
      if (!isFinite(precioOferta) || precioOferta < 0) {
        errors.push("Si en_oferta es SI, precio_oferta debe ser un nÃºmero mayor o igual a 0.");
      } else if (isFinite(precio) && precioOferta >= precio) {
        errors.push("El precio de oferta debe ser menor que el precio normal.");
      }
    } else if (enOferta === false && productCellTextValue(row.precioOfertaRaw) !== "") {
      warnings.push("Como en_oferta es NO, el precio_oferta se guardarÃ¡ vacÃ­o.");
    }

    const precioProveedorRaw = productCellTextValue(row.precioProveedorRaw);
    const precioProveedor = parseProductNumber(row.precioProveedorRaw);
    if (precioProveedorRaw !== "" && (!isFinite(precioProveedor) || precioProveedor < 0)) {
      errors.push("El precio_proveedor debe ser un nÃºmero mayor o igual a 0.");
    }

    const activo = parseProductSiNo(row.activoRaw);
    if (activo === null) errors.push("La columna activo debe ser SI o NO.");

    const imageFile = matchKey ? fileMap.get(matchKey) : null;
    const exists = refKey ? existingMap.has(refKey) : false;

    return {
      numero: row.numero,
      referencia,
      refKey,
      nombre,
      descripcion: String(row.descripcion || ""),
      precio,
      categoria: String(row.categoria || "").trim(),
      proveedor: String(row.proveedor || "").trim(),
      tonos: parseProductTones(row.tonosRaw),
      stock,
      enOferta: enOferta === true,
      precioOferta: enOferta === true ? precioOferta : null,
      precioProveedor: precioProveedorRaw === "" ? null : precioProveedor,
      activo: activo === true,
      imageFile,
      imageUrl: null,
      errors,
      warnings,
      type: exists ? "update" : "new"
    };
  });

  const excelImageKeys = new Set(
    items.filter((item) => item.imageFile).map((item) => productImageKey(item.imageFile.name)).filter(Boolean)
  );
  const standaloneItems = images
    .filter((file) => !excelImageKeys.has(productImageKey(file.name)))
    .map((file) => {
      const key = productImageKey(file.name);
      const product = key ? existingImageMap.get(key) : null;
      return {
        numero: null,
        referencia: product ? product.referencia : key,
        refKey: product ? productReferenceKey(product.referencia) : key,
        nombre: product ? product.nombre : "",
        descripcion: product ? product.descripcion : null,
        imageFile: file,
        imageUrl: null,
        existing: product || null,
        errors: product ? [] : ["No hay ningÃºn producto con esa referencia en la base de datos."],
        warnings: [],
        type: "image"
      };
    });

  const allItems = items.concat(standaloneItems);
  productImportState.items = allItems;

  const nuevos = items.filter((item) => item.type === "new" && !item.errors.length).length;
  const actualizan = items.filter((item) => item.type === "update" && !item.errors.length).length;
  const conErrores = allItems.filter((item) => item.errors.length > 0).length;
  const imagenes = allItems.filter((item) => item.imageFile && !item.errors.length).length;
  const sinProducto = standaloneItems.filter((item) => item.errors.length).length;

  if (summary) {
    if (!rows.length) {
      summary.textContent =
        images.length + " imagen(es), " + (standaloneItems.length - sinProducto) +
        " con producto en la base, " + sinProducto + " sin producto";
    } else {
      summary.textContent =
        nuevos + " nuevos, " + actualizan + " se actualizan, " + conErrores + " con errores, " + imagenes + " imÃ¡genes";
    }
  }

  if (imageHint) {
    const notes = [];
    if (sinProducto) {
      notes.push(sinProducto + " imagen(es) no coinciden con ninguna referencia del Excel ni de la base de datos.");
    }
    if (productImportState.imageErrors.length) {
      notes.push(productImportState.imageErrors.join(" "));
    }
    imageHint.className = "import-hint" + (notes.length ? " is-error" : "");
    imageHint.textContent = notes.join(" ");
  }

  renderProductImportList(allItems, [], productImportState.imageErrors);

  if (confirmBtn) {
    confirmBtn.textContent = rows.length ? "Importar productos" : "Aplicar imÃ¡genes";
    confirmBtn.disabled = productImportState.running || !allItems.some((item) => !item.errors.length);
  }
}

function productCellTextValue(value) {
  const raw = productUnwrapCellValue(value);
  if (raw === null || raw === undefined) return "";
  return String(raw).trim();
}

function renderProductImportList(items, unmatchedImages, imageErrors) {
  const cont = document.getElementById("productImportList");
  if (!cont) return;
  cont.textContent = "";

  items.forEach((item) => {
    const errors = item.errors || [];
    const warnings = item.warnings || [];
    const isImage = item.type === "image";
    const isUpdate = item.type === "update" || isImage;

    const card = document.createElement("div");
    card.className = "import-item " + (errors.length ? "is-error" : isUpdate ? "is-update" : "is-new");

    const head = document.createElement("div");
    head.className = "import-item-head";

    const title = document.createElement("div");
    title.className = "import-item-title";
    title.textContent = isImage
      ? item.imageFile.name
      : item.nombre || item.referencia || "Fila " + item.numero;
    head.appendChild(title);

    const badge = document.createElement("span");
    badge.className = "import-badge " + (errors.length ? "error" : isUpdate ? "update" : "new");
    badge.textContent = errors.length ? "Error" : isImage ? "Imagen" : isUpdate ? "Se actualiza" : "Nuevo";
    head.appendChild(badge);
    card.appendChild(head);

    const meta = document.createElement("div");
    meta.className = "import-item-meta";
    const metaParts = isImage
      ? [
          "Ref. " + (item.referencia || "-"),
          item.nombre ? "Producto: " + item.nombre : "Producto: -",
          "Archivo: " + item.imageFile.name
        ]
      : [
          "Ref. " + (item.referencia || "-"),
          isFinite(item.precio) ? formatPrecio(item.precio) : "Precio invÃ¡lido",
          "Stock: " + (Number.isInteger(item.stock) ? item.stock : "-"),
          "CategorÃ­a: " + (item.categoria || "-"),
          "Proveedor: " + (item.proveedor || "-"),
          "Tonos: " + ((item.tonos || []).length),
          item.enOferta ? "Oferta: " + formatPrecio(item.precioOferta) : "Sin oferta",
          item.imageFile ? "Imagen: " + item.imageFile.name : "Sin imagen"
        ];
    metaParts.forEach((text) => {
      const span = document.createElement("span");
      span.textContent = text;
      meta.appendChild(span);
    });
    card.appendChild(meta);

    warnings.forEach((warning) => {
      const p = document.createElement("p");
      p.className = "import-warning";
      p.textContent = warning;
      card.appendChild(p);
    });

    errors.forEach((error) => {
      const p = document.createElement("p");
      p.className = "import-error";
      p.textContent = error;
      card.appendChild(p);
    });

    cont.appendChild(card);
  });

  if (unmatchedImages.length || imageErrors.length) {
    const card = document.createElement("div");
    card.className = "import-item is-update";

    const head = document.createElement("div");
    head.className = "import-item-head";
    const title = document.createElement("div");
    title.className = "import-item-title";
    title.textContent = unmatchedImages.length
      ? "ImÃ¡genes sin producto coincidente"
      : "ImÃ¡genes no cargadas";
    head.appendChild(title);
    card.appendChild(head);

    unmatchedImages.slice(0, 25).forEach((file) => {
      const p = document.createElement("p");
      p.className = "import-warning";
      p.textContent = file.name + ": no hay una referencia igual en el Excel.";
      card.appendChild(p);
    });
    if (unmatchedImages.length > 25) {
      const p = document.createElement("p");
      p.className = "import-warning";
      p.textContent = "+" + (unmatchedImages.length - 25) + " imagen(es) mÃ¡s.";
      card.appendChild(p);
    }

    imageErrors.forEach((error) => {
      const p = document.createElement("p");
      p.className = "import-error";
      p.textContent = error;
      card.appendChild(p);
    });

    cont.appendChild(card);
  }
}

function downloadProductTemplate() {
  if (typeof ExcelJS === "undefined") {
    showToast("ExcelJS no estÃ¡ cargado.", "error", "Error");
    return;
  }

  try {
    const workbook = new ExcelJS.Workbook();
    const products = workbook.addWorksheet("productos");
    const videos = workbook.addWorksheet("videos");

    products.columns = PRODUCT_IMPORT_COLUMNS.map((header) => ({
      header,
      key: header,
      width: header === "descripcion" ? 44 : header === "nombre" ? 30 : 18
    }));

    products.addRow({
      referencia: "EJ-001",
      nombre: "Labial mate",
      descripcion: "Labial de larga duraciÃ³n",
      precio: 45000,
      categoria: "Maquillaje",
      proveedor: "Proveedor ejemplo",
      tonos: "Rojo|Nude",
      stock: 12,
      en_oferta: "SI",
      precio_oferta: 39900,
      precio_proveedor: 22000,
      activo: "SI"
    });

    videos.columns = [
      { header: "titulo", key: "titulo", width: 34 },
      { header: "descripcion", key: "descripcion", width: 52 },
      { header: "archivo", key: "archivo", width: 28 },
      { header: "activo", key: "activo", width: 12 }
    ];

    videos.addRow({
      titulo: "Labial mate",
      descripcion: "AplicaciÃ³n paso a paso",
      archivo: "lampina.mp4",
      activo: "SI"
    });

    [products, videos].forEach((worksheet) => {
      const headerRow = worksheet.getRow(1);
      headerRow.font = { bold: true };
      headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFCEAFB" } };
      worksheet.views = [{ state: "frozen", ySplit: 1 }];
    });

    workbook.xlsx
      .writeBuffer()
      .then((buffer) => {
        const blob = new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "plantilla_catalogo.xlsx";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      })
      .catch((error) => {
        showToast(error.message || "No se pudo generar la plantilla.", "error", "Error");
      });
  } catch (error) {
    showToast(error.message || "No se pudo generar la plantilla.", "error", "Error");
  }
}

function styleCatalogSheet(worksheet) {
  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEC4899" } };
  headerRow.alignment = { vertical: "top", wrapText: true };
  worksheet.views = [{ state: "frozen", ySplit: 1 }];

  worksheet.eachRow((row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
    });
  });
}

function exportSiNo(value) {
  if (value === true || value === 1) return "SI";
  if (typeof value === "string") return /^s[iÃ­]$/i.test(value.trim()) ? "SI" : "NO";
  return "NO";
}

function addSiNoValidation(worksheet, columnNumber) {
  const end = Math.max(1000, worksheet.rowCount + 200);
  const letter = worksheet.getColumn(columnNumber).letter;
  worksheet.dataValidations.add(`${letter}2:${letter}${end}`, {
    type: "list",
    allowBlank: true,
    formulae: ['"SI,NO"']
  });
}

function showCurrentCatalogError(message) {
  const report = document.getElementById("productImportReport");
  if (!report) return;
  report.className = "import-report is-error";
  report.textContent = "";
  report.appendChild(createEl("p", "import-report-title", "No se pudo generar el Excel actual."));
  report.appendChild(createEl("p", null, message));
}

async function downloadCurrentCatalog() {
  const btn = document.getElementById("downloadCurrentCatalogBtn");
  const originalText = btn ? btn.textContent : "Descargar Excel actual";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Generando Excel...";
  }

  const report = document.getElementById("productImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  try {
    if (typeof ExcelJS === "undefined") throw new Error("ExcelJS no estÃ¡ cargado.");

    const [productos, videos] = await Promise.all([
      fetchAllTableRows("productos", EXPORT_PRODUCTOS_SELECT, 1000),
      fetchAllTableRows("videos_uso", VIDEO_SELECT, 1000, { column: "titulo", ascending: true })
    ]);

    const workbook = new ExcelJS.Workbook();
    const productsSheet = workbook.addWorksheet("productos");
    productsSheet.columns = PRODUCT_IMPORT_COLUMNS.map((header, index) => ({
      header,
      key: header,
      width: EXPORT_PRODUCT_WIDTHS[index]
    }));

    productos.forEach((p) => {
      const inventario = firstRel(p.inventario);
      productsSheet.addRow({
        referencia: p.referencia === null || p.referencia === undefined ? "" : String(p.referencia),
        nombre: p.nombre === null || p.nombre === undefined ? "" : String(p.nombre),
        descripcion: p.descripcion === null || p.descripcion === undefined ? "" : String(p.descripcion),
        precio: p.precio === null || p.precio === undefined ? null : Number(p.precio),
        categoria: p.categoria === null || p.categoria === undefined ? "" : String(p.categoria),
        proveedor: productProviderName(firstRel(p.proveedores)),
        tonos: Array.isArray(p.tonos)
          ? p.tonos.join("; ")
          : p.tonos === null || p.tonos === undefined ? "" : String(p.tonos),
        stock:
          inventario && inventario.cantidad_disponible !== null && inventario.cantidad_disponible !== undefined
            ? Number(inventario.cantidad_disponible)
            : 0,
        en_oferta: exportSiNo(p.en_oferta),
        precio_oferta:
          p.precio_oferta === null || p.precio_oferta === undefined ? null : Number(p.precio_oferta),
        precio_proveedor:
          p.pedidos_clientes === null || p.pedidos_clientes === undefined ? null : Number(p.pedidos_clientes),
        activo: exportSiNo(p.activo)
      });
    });

    const videosSheet = workbook.addWorksheet("videos");
    videosSheet.columns = [
      { header: "titulo", key: "titulo", width: 34 },
      { header: "descripcion", key: "descripcion", width: 52 },
      { header: "archivo", key: "archivo", width: 28 },
      { header: "activo", key: "activo", width: 12 }
    ];
    videos.forEach((v) => {
      videosSheet.addRow({
        titulo: v.titulo === null || v.titulo === undefined ? "" : String(v.titulo),
        descripcion: v.descripcion === null || v.descripcion === undefined ? "" : String(v.descripcion),
        archivo: v.archivo === null || v.archivo === undefined ? "" : String(v.archivo),
        activo: exportSiNo(v.activo)
      });
    });

    styleCatalogSheet(productsSheet);
    styleCatalogSheet(videosSheet);

    productsSheet.getColumn(1).eachCell({ includeEmpty: false }, (cell, rowNumber) => {
      if (rowNumber > 1) cell.numFmt = "@";
    });
    [4, 10, 11].forEach((columnNumber) => {
      productsSheet.getColumn(columnNumber).eachCell({ includeEmpty: false }, (cell, rowNumber) => {
        if (rowNumber > 1 && cell.value !== null && cell.value !== undefined && cell.value !== "") {
          cell.numFmt = EXPORT_PRICE_FORMAT;
        }
      });
    });

    addSiNoValidation(productsSheet, 9);
    addSiNoValidation(productsSheet, 12);
    addSiNoValidation(videosSheet, 4);

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "Catalogo_Aurea_" + new Date().toISOString().slice(0, 10) + ".xlsx";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    if (btn) btn.textContent = "Listo";
  } catch (error) {
    const message = translateError(error, "No se pudo generar el Excel actual.");
    showCurrentCatalogError(message);
    showToast(message, "error", "Excel actual");
    if (btn) btn.textContent = originalText;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setProductImportProgress(current, total, text) {
  const wrap = document.getElementById("productImportProgressWrap");
  const bar = document.getElementById("productImportProgressBar");
  const label = document.getElementById("productImportProgressText");
  if (wrap) wrap.hidden = false;
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : 0;
  if (bar) bar.style.width = pct + "%";
  if (label) label.textContent = text || current + " de " + total;
}

function buildProductPayload(item, providerField, providerMap, existing) {
  const payload = {
    referencia: item.referencia,
    nombre: item.nombre,
    precio: Number(item.precio),
    activo: item.activo,
    en_oferta: item.enOferta,
    descripcion: item.descripcion || existing?.descripcion || null,
    categoria: item.categoria || existing?.categoria || null,
    tonos: item.tonos.length ? item.tonos : Array.isArray(existing?.tonos) ? existing.tonos : [],
    pedidos_clientes:
      item.precioProveedor !== null
        ? Number(item.precioProveedor)
        : existing?.pedidos_clientes !== null && existing?.pedidos_clientes !== undefined
          ? existing.pedidos_clientes
          : null,
    precio_oferta: item.enOferta ? Number(item.precioOferta) : null
  };

  let providerId = null;
  if (item.proveedor) {
    const provider = providerMap.get(productReferenceKey(item.proveedor));
    providerId = productProviderId(provider);
  }
  if (providerId === null && existing && existing[providerField] !== null && existing[providerField] !== undefined) {
    providerId = existing[providerField];
  }
  payload[providerField] = providerId;

  return payload;
}

async function updateProductInventory(items, idMap) {
  const sb = getSupabase();
  const failures = [];
  const rows = items
    .map((item) => {
      const id = idMap.get(item.refKey);
      if (id === null || id === undefined) return null;
      return { id_producto: id, cantidad_disponible: item.stock };
    })
    .filter(Boolean);

  for (let index = 0; index < rows.length; index += PRODUCT_UPSERT_BATCH) {
    const chunk = rows.slice(index, index + PRODUCT_UPSERT_BATCH);
    const { error } = await sb.from("inventario").upsert(chunk, { onConflict: "id_producto" });

    if (!error) continue;

    for (const row of chunk) {
      const single = await sb.from("inventario").upsert(row, { onConflict: "id_producto" });
      if (single.error) {
        failures.push({
          referencia: items.find((item) => idMap.get(item.refKey) === row.id_producto)?.referencia || "",
          message: translateError(single.error, "No se pudo actualizar el stock")
        });
      }
    }
  }

  return failures;
}

async function updateProductImages(items, idMap) {
  const sb = getSupabase();
  const failures = [];

  for (let index = 0; index < items.length; index += 5) {
    const chunk = items.slice(index, index + 5);
    await Promise.all(
      chunk.map(async (item) => {
        const id = idMap.get(item.refKey);
        if (id === null || id === undefined) {
          failures.push({
            referencia: item.referencia,
            archivo: item.imageFile ? item.imageFile.name : "",
            message: "No se encontrÃ³ el id del producto para actualizar la imagen."
          });
          return;
        }

        const { error, count } = await sb
          .from("productos")
          .update({ imagen_url: item.imageUrl }, { count: "exact" })
          .eq("id_producto", id);

        if (error) {
          failures.push({
            referencia: item.referencia,
            archivo: item.imageFile ? item.imageFile.name : "",
            message: translateError(error, "No se pudo actualizar la imagen del producto")
          });
        } else if (count !== null && count !== undefined && Number(count) === 0) {
          failures.push({
            referencia: item.referencia,
            archivo: item.imageFile ? item.imageFile.name : "",
            message: "No se encontrÃ³ el producto para actualizar la imagen."
          });
        }
      })
    );
  }

  return failures;
}

async function verifyProductImageUrls(items, idMap) {
  const expected = items.filter((item) => {
    const id = idMap.get(item.refKey);
    return item.imageUrl && id !== null && id !== undefined;
  });
  if (!expected.length) return { images: 0, mismatches: [] };

  const rows = await fetchProductRowsByReferences(
    expected.map((item) => item.referencia),
    "referencia, imagen_url"
  );
  const rowMap = new Map();
  rows.forEach((row) => {
    const key = productReferenceKey(row.referencia);
    if (key) rowMap.set(key, row);
  });

  let images = 0;
  const mismatches = [];
  expected.forEach((item) => {
    const row = rowMap.get(item.refKey);
    if (!row || String(row.imagen_url || "") !== String(item.imageUrl)) {
      mismatches.push({ referencia: item.referencia, motivo: "Diferencias en: imagen_url." });
    } else {
      images++;
    }
  });

  return { images, mismatches };
}

async function hideMissingProducts(excelReferences) {
  const all = await fetchAllTableRows("productos", "id_producto, referencia, activo", 1000);
  const present = new Set(excelReferences.map(productReferenceKey).filter(Boolean));
  const missing = all.filter((product) => {
    const key = productReferenceKey(product.referencia);
    return key && !present.has(key);
  });

  if (!missing.length) return { hidden: 0, failures: [] };

  const failures = [];
  let hidden = 0;
  const ids = missing.map((product) => product.id_producto).filter((id) => id !== null && id !== undefined);

  for (let index = 0; index < ids.length; index += PRODUCT_UPSERT_BATCH) {
    const chunk = ids.slice(index, index + PRODUCT_UPSERT_BATCH);
    const { error, count } = await getSupabase()
      .from("productos")
      .update({ activo: false }, { count: "exact" })
      .in("id_producto", chunk);
    if (error) {
      failures.push(translateError(error, "No se pudieron ocultar algunos productos"));
    } else {
      hidden += Number(count || 0);
    }
  }

  return { hidden, failures };
}

async function verifyProductImport(items, idMap) {
  const expected = items.filter((item) => idMap.get(item.refKey) !== null && idMap.get(item.refKey) !== undefined);
  if (!expected.length) {
    return { products: 0, stock: 0, images: 0, mismatches: [] };
  }

  const rows = await fetchProductRowsByReferences(expected.map((item) => item.referencia), PRODUCT_VERIFY_SELECT);
  const rowMap = new Map();
  rows.forEach((row) => {
    const key = productReferenceKey(row.referencia);
    if (key) rowMap.set(key, row);
  });

  let products = 0;
  let stock = 0;
  let images = 0;
  const mismatches = [];

  expected.forEach((item) => {
    const row = rowMap.get(item.refKey);
    if (!row) {
      mismatches.push({ referencia: item.referencia, motivo: "No se encontrÃ³ el producto en la base de datos." });
      return;
    }

    const productDiffs = [];
    if (String(row.nombre || "").trim() !== item.nombre) productDiffs.push("nombre");

    if (Math.abs(Number(row.precio) - Number(item.precio)) > 0.01) productDiffs.push("precio");

    if ((row.activo === true) !== item.activo) productDiffs.push("activo");

    if ((row.en_oferta === true) !== item.enOferta) {
      productDiffs.push("en_oferta");
    } else if (item.enOferta) {
      const storedOffer = row.precio_oferta === null || row.precio_oferta === undefined ? null : Number(row.precio_oferta);
      if (storedOffer === null || Math.abs(storedOffer - Number(item.precioOferta)) > 0.01) {
        productDiffs.push("precio_oferta");
      }
    } else if (row.precio_oferta !== null && row.precio_oferta !== undefined) {
      productDiffs.push("precio_oferta");
    }

    const inventory = getInventario(row);
    const storedStock =
      inventory && inventory.cantidad_disponible !== null && inventory.cantidad_disponible !== undefined
        ? Number(inventory.cantidad_disponible)
        : null;
    const stockOk = storedStock === Number(item.stock);

    let imageOk = true;
    if (item.imageUrl) {
      imageOk = String(row.imagen_url || "") === String(item.imageUrl);
    }

    const diffs = productDiffs.slice();
    if (!stockOk) diffs.push("stock");
    if (!imageOk) diffs.push("imagen_url");

    if (!productDiffs.length) products++;
    if (stockOk) stock++;
    if (imageOk && item.imageUrl) images++;

    if (diffs.length) {
      mismatches.push({
        referencia: item.referencia,
        motivo: "Diferencias en: " + diffs.join(", ") + "."
      });
    }
  });

  return { products, stock, images, mismatches };
}

function productReportCsv(rows) {
  const header = ["referencia", "tipo", "archivo", "detalle"];
  const lines = [header.join(",")];
  rows.forEach((row) => {
    const values = [row.referencia, row.tipo, row.archivo, row.detalle].map((value) => {
      const text = String(value || "").replace(/"/g, '""');
      return '"' + text + '"';
    });
    lines.push(values.join(","));
  });
  return "\uFEFFsep=,\r\n" + lines.join("\r\n");
}

function downloadProductImportReport() {
  const rows = productImportState.lastReportRows || [];
  if (!rows.length) {
    showToast("No hay incidencias para exportar.", "info", "Informe");
    return;
  }

  const blob = new Blob([productReportCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "informe_importacion_productos_" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function showProductImportReport(success, total, productFailures, imageFailures, inventoryFailures, providerFailures, hideResult, verification, verificationError, generalError, imagesApplied) {
  const report = document.getElementById("productImportReport");
  if (!report) return;
  report.textContent = "";

  const failures = [];
  productFailures.forEach((failure) => {
    failures.push({ referencia: failure.referencia, tipo: "Error de producto", archivo: "", detalle: failure.message });
  });
  imageFailures.forEach((failure) => {
    failures.push({ referencia: failure.referencia, tipo: "Error de imagen", archivo: failure.archivo, detalle: failure.message });
  });
  providerFailures.forEach((message) => {
    failures.push({ referencia: "", tipo: "Error de proveedor", archivo: "", detalle: message });
  });
  inventoryFailures.forEach((failure) => {
    failures.push({ referencia: failure.referencia, tipo: "Error de stock", archivo: "", detalle: failure.message });
  });
  if (hideResult && hideResult.failures) {
    hideResult.failures.forEach((message) => {
      failures.push({ referencia: "", tipo: "Error al ocultar", archivo: "", detalle: message });
    });
  }
  if (verification) {
    verification.mismatches.forEach((mismatch) => {
      failures.push({ referencia: mismatch.referencia, tipo: "VerificaciÃ³n", archivo: "", detalle: mismatch.motivo });
    });
  }
  if (verificationError) {
    failures.push({ referencia: "", tipo: "VerificaciÃ³n", archivo: "", detalle: verificationError });
  }
  if (generalError) {
    failures.push({ referencia: "", tipo: "Error general", archivo: "", detalle: generalError });
  }
  productImportState.items
    .filter((item) => item.errors.length)
    .forEach((item) => {
      failures.push({
        referencia: item.referencia,
        tipo: "ValidaciÃ³n",
        archivo: item.imageFile ? item.imageFile.name : "",
        detalle: item.errors.join(" ")
      });
    });

  productImportState.lastReportRows = failures;

  report.className = "import-report " + (failures.length ? "is-error" : "is-success");

  const title = document.createElement("p");
  title.className = "import-report-title";
  const imageText = imagesApplied ? " y se aplicaron " + imagesApplied + " imagen(es)" : "";
  title.textContent = total
    ? "Se importaron " + success + " de " + total + " producto(s)" + imageText +
      (failures.length ? ". Incidencias: " + failures.length + "." : " correctamente.")
    : "Se aplicaron " + Number(imagesApplied || 0) + " imagen(es)" +
      (failures.length ? ". Incidencias: " + failures.length + "." : " correctamente.");
  report.appendChild(title);

  if (hideResult) {
    const hideText = document.createElement("p");
    hideText.textContent =
      "Productos ocultados: " + hideResult.hidden + ". No se eliminÃ³ ningÃºn registro.";
    report.appendChild(hideText);
  }

  if (verification) {
    const verified = document.createElement("p");
    verified.className = "import-verification";
    verified.textContent =
      "Verificado en la base de datos: " + verification.products + " productos, " +
      verification.stock + " stock, " + verification.images + " imÃ¡genes";
    report.appendChild(verified);
  }

  if (failures.length) {
    const list = document.createElement("ul");
    failures.slice(0, 40).forEach((failure) => {
      const li = document.createElement("li");
      li.textContent =
        (failure.referencia ? failure.referencia + ": " : "") +
        (failure.archivo ? failure.archivo + ": " : "") +
        failure.detalle;
      list.appendChild(li);
    });
    if (failures.length > 40) {
      const li = document.createElement("li");
      li.textContent = "+" + (failures.length - 40) + " incidencia(s) mÃ¡s. Descarga el CSV para verlas todas.";
      list.appendChild(li);
    }
    report.appendChild(list);
  }

  const actions = document.createElement("div");
  actions.className = "import-report-actions";

  if (failures.length) {
    const csvBtn = document.createElement("button");
    csvBtn.type = "button";
    csvBtn.className = "btn btn-secondary btn-sm";
    csvBtn.textContent = "Descargar informe CSV";
    csvBtn.addEventListener("click", downloadProductImportReport);
    actions.appendChild(csvBtn);
  }

  const catalogLink = document.createElement("a");
  catalogLink.className = "btn btn-secondary btn-sm";
  catalogLink.href = "index.html#catalogo";
  catalogLink.target = "_blank";
  catalogLink.rel = "noopener";
  catalogLink.textContent = "Ver catÃ¡logo pÃºblico";
  actions.appendChild(catalogLink);

  report.appendChild(actions);
}

async function importProductsFromExcel() {
  if (productImportState.running) return;

  const validItems = productImportState.items.filter((item) => !item.errors.length);
  if (!validItems.length) {
    showToast("No hay productos ni imÃ¡genes vÃ¡lidos para importar.", "error", "ImportaciÃ³n");
    return;
  }

  const productItems = validItems.filter((item) => item.type !== "image");
  const imageItems = validItems.filter((item) => item.imageFile);
  const standaloneImageItems = imageItems.filter((item) => item.type === "image");

  const hideInput = document.getElementById("productHideMissing");
  let hideMissing = !!(hideInput && hideInput.checked) && productItems.length > 0;
  const excelReferences = productImportState.excelRows.map((row) => row.referencia);

  if (hideMissing) {
    try {
      const all = await fetchAllTableRows("productos", "id_producto, referencia, activo", 1000);
      const present = new Set(excelReferences.map(productReferenceKey).filter(Boolean));
      const missing = all.filter((product) => {
        const key = productReferenceKey(product.referencia);
        return key && !present.has(key);
      });

      if (!missing.length) {
        hideMissing = false;
        showToast("Todos los productos de la base ya vienen en el archivo.", "info", "Ocultar productos");
      } else if (!confirm("Se ocultarÃ¡n " + missing.length + " producto(s) que no vienen en el Excel. No se eliminarÃ¡n. Â¿Continuar?")) {
        hideMissing = false;
        if (hideInput) hideInput.checked = false;
      }
    } catch (error) {
      hideMissing = false;
      showToast(translateError(error, "No se pudo preparar la ocultaciÃ³n"), "error", "ImportaciÃ³n");
    }
  }

  productImportState.running = true;
  productImportState.lastReportRows = [];
  validItems.forEach((item) => {
    item.imageUrl = null;
  });

  const confirmBtn = document.getElementById("productImportConfirmBtn");
  const clearBtn = document.getElementById("productImportClearBtn");
  if (confirmBtn) confirmBtn.disabled = true;
  if (clearBtn) clearBtn.disabled = true;

  const report = document.getElementById("productImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  let totalSteps = productItems.length + imageItems.length;
  let completedSteps = 0;
  let imagesApplied = 0;
  const productFailures = [];
  const imageFailures = [];
  const providerFailures = [];
  const inventoryFailures = [];
  let hideResult = null;
  let verification = null;
  let verificationError = "";
  const idMap = new Map();

  setProductImportProgress(0, totalSteps, "Preparando importaciÃ³n...");

  try {
    const sb = getSupabase();
    const providerResult = productItems.length
      ? await ensureProductProviders(productItems.map((item) => item.proveedor))
      : { map: new Map(), errors: [] };
    providerResult.errors.forEach((message) => providerFailures.push(message));

    const providerField = productItems.some((item) => item.proveedor)
      ? await getProductProviderField(sb)
      : "id_proveedor";

    const existingRows = productItems.length
      ? await fetchProductRowsByReferences(productItems.map((item) => item.referencia), "*")
      : [];
    const existingMap = new Map();
    existingRows.forEach((row) => {
      const key = productReferenceKey(row.referencia);
      if (key) existingMap.set(key, row);
    });

    const importable = [];
    productItems.forEach((item) => {
      if (item.proveedor && !providerResult.map.has(productReferenceKey(item.proveedor))) {
        productFailures.push({
          referencia: item.referencia,
          message: "No se pudo crear o encontrar el proveedor " + item.proveedor + "."
        });
        return;
      }
      importable.push(item);
    });

    totalSteps = importable.length + imageItems.length;
    setProductImportProgress(0, totalSteps, "Preparando importaciÃ³n...");

    let imagesDone = 0;
    for (let index = 0; index < imageItems.length; index += 3) {
      const chunk = imageItems.slice(index, index + 3);
      await Promise.all(
        chunk.map(async (item) => {
          try {
            item.imageUrl = await uploadProductImage(item.imageFile, item.referencia);
          } catch (error) {
            imageFailures.push({
              referencia: item.referencia,
              archivo: item.imageFile.name,
              message: supabaseErrorMessage(error, "No se pudo subir la imagen")
            });
          } finally {
            imagesDone++;
            completedSteps++;
            setProductImportProgress(
              completedSteps,
              totalSteps,
              "ImÃ¡genes: " + imagesDone + " de " + imageItems.length
            );
          }
        })
      );
    }

    let productsDone = 0;
    for (let index = 0; index < importable.length; index += PRODUCT_UPSERT_BATCH) {
      const chunk = importable.slice(index, index + PRODUCT_UPSERT_BATCH);
      const payloads = chunk.map((item) =>
        buildProductPayload(item, providerField, providerResult.map, existingMap.get(item.refKey))
      );
      const result = await sb
        .from("productos")
        .upsert(payloads, { onConflict: "referencia" })
        .select("id_producto, referencia");

      if (!result.error) {
        (Array.isArray(result.data) ? result.data : []).forEach((row) => {
          const key = productReferenceKey(row.referencia);
          if (key) idMap.set(key, row.id_producto);
        });
      } else {
        for (const item of chunk) {
          const payload = buildProductPayload(item, providerField, providerResult.map, existingMap.get(item.refKey));
          const single = await sb
            .from("productos")
            .upsert(payload, { onConflict: "referencia" })
            .select("id_producto, referencia")
            .single();

          if (single.error) {
            productFailures.push({
              referencia: item.referencia,
              message: translateError(single.error, "No se pudo guardar el producto")
            });
          } else if (single.data && single.data.id_producto !== null && single.data.id_producto !== undefined) {
            idMap.set(item.refKey, single.data.id_producto);
          }
        }
      }

      productsDone += chunk.length;
      completedSteps += chunk.length;
      setProductImportProgress(
        completedSteps,
        totalSteps,
        "Productos: " + productsDone + " de " + importable.length
      );
    }

    const importedItems = importable.filter((item) => idMap.has(item.refKey));
    inventoryFailures.push.apply(inventoryFailures, await updateProductInventory(importedItems, idMap));

    if (imageItems.length) {
      const imageRows = await fetchProductRowsByReferences(
        imageItems.map((item) => item.referencia),
        "id_producto, referencia"
      );
      imageRows.forEach((row) => {
        const key = productReferenceKey(row.referencia);
        if (key) idMap.set(key, row.id_producto);
      });
    }

    const appliedImages = imageItems.filter((item) => item.imageUrl && idMap.has(item.refKey));
    const imageUpdateFailures = await updateProductImages(appliedImages, idMap);
    imageUpdateFailures.forEach((failure) => imageFailures.push(failure));
    imagesApplied = appliedImages.length - imageUpdateFailures.length;

    if (hideMissing) {
      const result = await hideMissingProducts(excelReferences);
      hideResult = { hidden: result.hidden, failures: result.failures };
    }

    try {
      verification = productItems.length
        ? await verifyProductImport(importable, idMap)
        : { products: 0, stock: 0, images: 0, mismatches: [] };
    } catch (error) {
      verificationError = translateError(error, "No se pudo verificar la importaciÃ³n");
    }

    if (verification && standaloneImageItems.length) {
      const imageVerification = await verifyProductImageUrls(standaloneImageItems, idMap);
      verification.images += imageVerification.images;
      verification.mismatches.push.apply(verification.mismatches, imageVerification.mismatches);
    }

    try {
      await loadProducts();
    } catch (error) {
      /* el informe se muestra igual */
    }

    await buildProductImportPreview();
    showProductImportReport(
      importedItems.length,
      productItems.length,
      productFailures,
      imageFailures,
      inventoryFailures,
      providerFailures,
      hideResult,
      verification,
      verificationError,
      "",
      imagesApplied
    );

    const hasValidationErrors = productImportState.items.some((item) => item.errors.length);
    const hasHideErrors = !!(hideResult && hideResult.failures.length);
    if (productFailures.length || imageFailures.length || inventoryFailures.length || providerFailures.length || hasValidationErrors || hasHideErrors || (verification && verification.mismatches.length) || verificationError) {
      showToast("ImportaciÃ³n terminada con incidencias. Revisa el informe.", "error", "Importar productos");
    } else {
      showToast(
        productItems.length
          ? "Productos importados y verificados correctamente."
          : "ImÃ¡genes aplicadas y verificadas correctamente.",
        "success"
      );
    }
  } catch (error) {
    const message = translateError(error, "No se pudo completar la importaciÃ³n");
    showProductImportReport(
      idMap.size,
      productItems.length,
      productFailures,
      imageFailures,
      inventoryFailures,
      providerFailures,
      hideResult,
      verification,
      verificationError,
      message,
      imagesApplied
    );
    showToast(message, "error", "Importar productos");
  } finally {
    productImportState.running = false;
    if (clearBtn) clearBtn.disabled = false;
    if (confirmBtn) {
      confirmBtn.disabled = productImportState.items.filter((item) => !item.errors.length).length === 0;
    }
  }
}

function resetProductImport() {
  productImportState.excelRows = [];
  productImportState.excelFileName = "";
  productImportState.images = [];
  productImportState.imageErrors = [];
  productImportState.items = [];
  productImportState.running = false;
  productImportState.lastReportRows = [];

  const excelInput = document.getElementById("productExcelInput");
  const imageInput = document.getElementById("productImageInput");
  if (excelInput) excelInput.value = "";
  if (imageInput) imageInput.value = "";

  const excelLabel = document.getElementById("productExcelFileName");
  const imageLabel = document.getElementById("productImageFileName");
  if (excelLabel) excelLabel.textContent = "Archivo .xlsx";
  if (imageLabel) imageLabel.textContent = "Puedes seleccionar varias imÃ¡genes";

  const summary = document.getElementById("productImportSummary");
  if (summary) summary.textContent = "";
  const imageHint = document.getElementById("productImportImageHint");
  if (imageHint) {
    imageHint.className = "import-hint";
    imageHint.textContent = "";
  }
  renderProductImportList([], [], []);

  const report = document.getElementById("productImportReport");
  if (report) {
    report.className = "import-report";
    report.textContent = "";
  }

  const progress = document.getElementById("productImportProgressWrap");
  if (progress) progress.hidden = true;
  const bar = document.getElementById("productImportProgressBar");
  if (bar) bar.style.width = "0%";
  const progressText = document.getElementById("productImportProgressText");
  if (progressText) progressText.textContent = "";

  const confirmBtn = document.getElementById("productImportConfirmBtn");
  if (confirmBtn) {
    confirmBtn.textContent = "Importar productos";
    confirmBtn.disabled = true;
  }
  const clearBtn = document.getElementById("productImportClearBtn");
  if (clearBtn) clearBtn.disabled = false;
  const hideInput = document.getElementById("productHideMissing");
  if (hideInput) hideInput.checked = false;
}

function bindProductEvents() {
  const templateBtn = document.getElementById("downloadProductTemplateBtn");
  if (templateBtn) templateBtn.addEventListener("click", downloadProductTemplate);

  const currentCatalogBtn = document.getElementById("downloadCurrentCatalogBtn");
  if (currentCatalogBtn) currentCatalogBtn.addEventListener("click", downloadCurrentCatalog);

  const excelInput = document.getElementById("productExcelInput");
  if (excelInput) {
    excelInput.addEventListener("change", () => {
      const file = excelInput.files ? excelInput.files[0] : null;
      if (file) handleProductExcelFile(file);
    });
  }

  const imageInput = document.getElementById("productImageInput");
  if (imageInput) {
    imageInput.addEventListener("change", () => handleProductImageFiles(imageInput.files));
  }

  const excelDrop = document.getElementById("productExcelDrop");
  const imageDrop = document.getElementById("productImageDrop");

  function bindProductDrop(dropZone, callback) {
    if (!dropZone) return;
    ["dragenter", "dragover"].forEach((eventName) => {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.add("is-dragging");
      });
    });
    ["dragleave", "dragend"].forEach((eventName) => {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.remove("is-dragging");
      });
    });
    dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      dropZone.classList.remove("is-dragging");
      callback(event.dataTransfer ? event.dataTransfer.files : null);
    });
  }

  bindProductDrop(excelDrop, (files) => {
    const file = files && files[0] ? files[0] : null;
    if (file) handleProductExcelFile(file);
  });

  bindProductDrop(imageDrop, (files) => handleProductImageFiles(files));

  const confirmBtn = document.getElementById("productImportConfirmBtn");
  if (confirmBtn) confirmBtn.addEventListener("click", importProductsFromExcel);

  const clearBtn = document.getElementById("productImportClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", resetProductImport);
}

/* =========================================================
   VISTAS / PESTAÃ‘AS
   ========================================================= */

function switchView(view) {
  state.view = view;

  const views = ["viewProductos", "viewPedidos", "viewResenas", "viewProveedor", "viewImportar", "viewVideos"];
  views.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = id === "view" + view.charAt(0).toUpperCase() + view.slice(1) ? "" : "none";
  });

  ["tabProductos", "tabPedidos", "tabResenas", "tabProveedor", "tabImportar", "tabVideos"].forEach((id) => {
    const tab = document.getElementById(id);
    if (!tab) return;
    const active = tab.getAttribute("data-view") === view;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  if (view === "pedidos" && !state.orderLoadingOnce && state.orders.length === 0) {
    loadOrders();
  }
  if (view === "pedidos" && !state.backup.summary && !state.backup.loading) {
    refreshBackupSummary();
  }
  if (view === "resenas" && !state.reviewLoadingOnce && state.resenas.length === 0) {
    loadResenas();
  }
  if (view === "proveedor" && typeof loadProveedor === "function") {
    loadProveedor();
  }
  if (view === "videos" && !state.videoLoadingOnce) {
    loadVideos();
  }
  if (view === "importar") {
    ensureVideoIndex();
  }
}

/* =========================================================
   PEDIDOS - carga
   ========================================================= */

async function loadOrderComprobantes(orders) {
  const map = {};
  state.orderComprobantes = map;
  const ids = (Array.isArray(orders) ? orders : [])
    .map((p) => p && p.id_pedido)
    .filter((id) => id !== null && id !== undefined);
  if (!ids.length) return;

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("comprobantes_pago")
      .select("*")
      .in("id_pedido", ids)
      .eq("anulado", false);
    if (error) throw error;

    (Array.isArray(data) ? data : []).forEach((comprobante) => {
      if (!comprobante) return;
      const key = String(comprobante.id_pedido);
      const prev = map[key];
      if (!prev) {
        map[key] = comprobante;
        return;
      }
      const fecha = comprobanteFechaValor(comprobante);
      const prevFecha = comprobanteFechaValor(prev);
      const tiempo = fecha ? (Date.parse(fecha) || 0) : 0;
      const prevTiempo = prevFecha ? (Date.parse(prevFecha) || 0) : -1;
      if (tiempo >= prevTiempo) map[key] = comprobante;
    });
  } catch (error) {
    console.warn("No se pudieron cargar los comprobantes:", supabaseErrorMessage(error, "error desconocido"));
  }
}

async function loadOrders() {
  if (state.orderLoading) return;
  state.orderLoading = true;
  showBox("ordLoadingBox", true);
  showBox("ordErrorBox", false);
  showBox("ordEmptyBox", false);
  showBox("ordTableWrap", false);
  document.getElementById("ordMobileCards").textContent = "";

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("pedidos")
      .select(SELECT_PEDIDOS)
      .order("fecha", { ascending: false });

    if (error) throw error;

    state.orders = Array.isArray(data) ? data : [];
    await loadOrderComprobantes(state.orders);
    state.orderLoadingOnce = true;
    state.orderLoading = false; 
    renderOrders();
  } catch (error) {
    showBox("ordLoadingBox", false);
    showBox("ordErrorBox", true);
    document.getElementById("ordErrorMessage").textContent =
      translateError(error, "Error al consultar pedidos");
  } finally {
    state.orderLoading = false;
  }
}

function filteredOrders() {
  const term = state.orderSearch.trim().toLowerCase();
  return state.orders.filter((p) => {
    if (state.orderFilter !== "todos" && p.estado !== state.orderFilter) return false;
    if (!term) return true;
    const cliente = getCliente(p);
    return (
      String(cliente && cliente.nombre).toLowerCase().includes(term) ||
      String(cliente && cliente.telefono).toLowerCase().includes(term) ||
      String(cliente && cliente.identificacion).toLowerCase().includes(term) ||
      String(p.referencia).toLowerCase().includes(term) ||
      String(p.id_pedido).includes(term)
    );
  });
}

function renderOrders() {
   showBox("ordLoadingBox", false); 
  if (state.orderLoading) return;

  renderOrderChips();
  updateOrderStats();

  const tabCount = document.getElementById("tabPedidosCount");
  if (tabCount) tabCount.textContent = state.orders.length;

  const list = filteredOrders();
  const hasData = state.orders.length > 0;
  const hasResults = list.length > 0;

  if (!hasData) {
    showBox("ordErrorBox", false);
    showBox("ordTableWrap", false);
    document.getElementById("ordMobileCards").textContent = "";
    showBox("ordEmptyBox", true);
    document.getElementById("ordEmptyTitle").textContent = "TodavÃ­a no hay pedidos";
    document.getElementById("ordEmptyMessage").textContent =
      "Los pedidos aparecerÃ¡n aquÃ­ solos, en tiempo real, sin recargar la pÃ¡gina.";
    return;
  }

  if (!hasResults) {
    showBox("ordErrorBox", false);
    showBox("ordTableWrap", false);
    document.getElementById("ordMobileCards").textContent = "";
    showBox("ordEmptyBox", true);
    document.getElementById("ordEmptyTitle").textContent = "Sin resultados";
    document.getElementById("ordEmptyMessage").textContent =
      "NingÃºn pedido coincide con la bÃºsqueda o el filtro seleccionado.";
    return;
  }

  showBox("ordEmptyBox", false);
  renderOrdersTable(list);
  renderOrdersMobile(list);
}

function renderOrderChips() {
  const cont = document.getElementById("orderChips");
  if (!cont) return;

  cont.textContent = "";
  ORDEN_ESTADOS.forEach((opt) => {
    const n = opt.value === "todos"
      ? state.orders.length
      : state.orders.filter((p) => p.estado === opt.value).length;
    const btn = createEl("button", "chip" + (state.orderFilter === opt.value ? " active" : ""));
    btn.type = "button";
    btn.setAttribute("data-order-filter", opt.value);
    btn.appendChild(document.createTextNode(opt.label));
    btn.appendChild(createEl("span", "chip-n", n));
    cont.appendChild(btn);
  });
}

function updateOrderStats() {
  const total = state.orders.length;
  const porCobrar = state.orders.filter((p) => p.estado === "pendiente_pago").length;
  const despacho = state.orders.filter((p) => p.estado === "en_despacho").length;
  const domicilio = state.orders.filter((p) => !isRecoge(p)).length;
  document.getElementById("ordStatTotal").textContent = total;
  document.getElementById("ordStatPendiente").textContent = porCobrar;
  document.getElementById("ordStatDespacho").textContent = despacho;
  document.getElementById("ordStatDomicilio").textContent = domicilio;
}

function entregaClass(pedido) {
  return isRecoge(pedido) ? "entrega-recoge" : "entrega-domicilio";
}

function estadoClass(value) {
  return String(value || "").replace(/[^a-z0-9_-]/gi, "");
}

function pagoNode(pedido) {
  const pago = getPago(pedido);
  if (!pago) return createEl("span", "envio-vacio", "Sin registro");

  const frag = document.createDocumentFragment();
  frag.appendChild(document.createTextNode(pago.metodo || "-"));
  frag.appendChild(document.createTextNode(" "));
  const estado = String(pago.estado || "pendiente");
  frag.appendChild(createEl("span", "badge-estado pago-" + estadoClass(estado), estado.replace(/_/g, " ")));
  return frag;
}

function envioInfoNode(pedido) {
  if (isRecoge(pedido)) {
    return createEl("span", "entrega-tag recoge", "Recoge en tienda");
  }
  const envio = getEnvio(pedido);
  if (!envio) return createEl("span", "envio-vacio", "Sin envÃ­o registrado");

  const frag = document.createDocumentFragment();
  frag.appendChild(createEl("div", "entrega-tag domicilio", "Domicilio"));
  frag.appendChild(createEl("div", null, envio.direccion || "Sin direcciÃ³n"));
  return frag;
}

function envioSelectNode(pedido) {
  if (isRecoge(pedido)) return createEl("span", "envio-vacio", "No aplica");
  const envio = getEnvio(pedido);
  const actual = envio && envio.estado ? envio.estado : "preparando";

  const select = createEl("select", "envio-select");
  select.setAttribute("data-action", "envio");
  select.setAttribute("data-id", String(pedido.id_pedido));
  ESTADOS_ENVIO.forEach((e) => {
    const option = createEl("option", null, e.label);
    option.value = e.value;
    if (e.value === actual) option.selected = true;
    select.appendChild(option);
  });
  return select;
}

function comprobanteMarkNode(pedido) {
  const comprobante = getComprobantePedido(pedido.id_pedido);
  if (!comprobante) return null;
  const total = comprobanteImagenesCount(comprobante);
  const texto = total
    ? total + (total === 1 ? " imagen" : " imágenes")
    : "Comprobante";
  return createEl("span", "comprobante-mark", texto);
}

function renderOrdersTable(list) {
  const tbody = document.getElementById("ordTableBody");
  tbody.textContent = "";

  list.forEach((p) => {
    const cliente = getCliente(p);
    const tr = createEl("tr", entregaClass(p));

    tr.appendChild(createEl("td", "cell-ref", p.referencia || p.id_pedido));

    const tdCliente = createEl("td");
    tdCliente.appendChild(createEl("strong", null, (cliente && cliente.nombre) || "Sin cliente"));
    tdCliente.appendChild(document.createElement("br"));

    const smallId = createEl("small", null, "ID: " + ((cliente && cliente.identificacion) || "-"));
    smallId.style.color = "#6B7280";
    tdCliente.appendChild(smallId);
    tdCliente.appendChild(document.createElement("br"));

    const smallTel = createEl("small", null, "Tel: " + ((cliente && cliente.telefono) || "-"));
    smallTel.style.color = "#6B7280";
    tdCliente.appendChild(smallTel);

    if (p.notas) {
      tdCliente.appendChild(document.createElement("br"));
      const smallNotas = createEl("small", null, "ðŸ“ " + p.notas);
      smallNotas.style.color = "#6B7280";
      tdCliente.appendChild(smallNotas);
    }
    tr.appendChild(tdCliente);

    const tdFecha = createEl("td", null, formatFecha(p.fecha));
    tdFecha.style.whiteSpace = "nowrap";
    tr.appendChild(tdFecha);

    tr.appendChild(createEl("td", "cell-price", formatPrecio(p.total)));

    const tdPago = createEl("td");
    tdPago.appendChild(pagoNode(p));
    const marca = comprobanteMarkNode(p);
    if (marca) tdPago.appendChild(marca);
    tr.appendChild(tdPago);

    const tdEstado = createEl("td");
    tdEstado.appendChild(createEl("span", "badge-estado " + estadoClass(p.estado), estadoPedidoLabel(p.estado)));
    tr.appendChild(tdEstado);

    const tdEnvio = createEl("td");
    tdEnvio.appendChild(envioInfoNode(p));
    tr.appendChild(tdEnvio);

    const tdAcciones = createEl("td", "cell-actions");
    tdAcciones.appendChild(envioSelectNode(p));
    if (esCobroPedido(p)) {
      tdAcciones.appendChild(actionButton("cobro", p.id_pedido, "Registrar cobro"));
    }
    tdAcciones.appendChild(actionButton("detail", p.id_pedido, "Detalle"));
    tr.appendChild(tdAcciones);

    tbody.appendChild(tr);
  });

  showBox("ordTableWrap", true);
}

function renderOrdersMobile(list) {
  const cont = document.getElementById("ordMobileCards");
  cont.textContent = "";

  list.forEach((p) => {
    const cliente = getCliente(p);
    const envio = getEnvio(p);
    const card = createEl("div", "ord-card " + entregaClass(p));

    const head = createEl("div", "ord-card-head");
    const headLeft = createEl("div");
    headLeft.appendChild(
      createEl("div", "entrega-tag " + (isRecoge(p) ? "recoge" : "domicilio"), isRecoge(p) ? "Recoge" : "Domicilio")
    );
    headLeft.appendChild(createEl("div", "ord-card-cliente", (cliente && cliente.nombre) || "Sin cliente"));
    headLeft.appendChild(createEl("div", "ord-card-ref", "Ref. " + (p.referencia || p.id_pedido)));
    head.appendChild(headLeft);

    const headRight = createEl("div");
    headRight.style.textAlign = "right";
    headRight.appendChild(createEl("div", "ord-card-total", formatPrecio(p.total)));
    headRight.appendChild(createEl("span", "badge-estado " + estadoClass(p.estado), estadoPedidoLabel(p.estado)));
    head.appendChild(headRight);
    card.appendChild(head);

    const meta = createEl("div", "ord-card-meta");
    meta.appendChild(createEl("span", null, (cliente && cliente.identificacion) || "-"));
    meta.appendChild(createEl("span", null, (cliente && cliente.telefono) || "-"));
    meta.appendChild(createEl("span", null, formatFecha(p.fecha)));

    const pagoSpan = createEl("span");
    pagoSpan.appendChild(pagoNode(p));
    const marca = comprobanteMarkNode(p);
    if (marca) pagoSpan.appendChild(marca);
    meta.appendChild(pagoSpan);
    card.appendChild(meta);

    card.appendChild(
      createEl(
        "div",
        "ord-card-envio",
        isRecoge(p) ? "Recoge en tienda" : "ðŸ“ " + ((envio && envio.direccion) || "Sin direcciÃ³n")
      )
    );

    if (p.notas) card.appendChild(createEl("div", "ord-card-notas", "ðŸ“ " + p.notas));

    const actions = createEl("div", "ord-card-actions");
    actions.appendChild(envioSelectNode(p));
    if (esCobroPedido(p)) {
      actions.appendChild(actionButton("cobro", p.id_pedido, "Registrar cobro"));
    }
    actions.appendChild(actionButton("detail", p.id_pedido, "Ver detalle"));
    card.appendChild(actions);

    cont.appendChild(card);
  });
}

/* =========================================================
   PEDIDOS - realtime
   ========================================================= */

function setRealtimeStatus(status, mensaje) {
  const bar = document.getElementById("realtimeBar");
  const text = document.getElementById("rtText");
  const btn = document.getElementById("reconnectBtn");
  if (!bar || !text) return;

  bar.classList.remove("live", "connecting", "error");
  if (status) bar.classList.add(status);
  text.textContent = mensaje;
  if (btn) btn.style.display = status === "error" ? "" : "none";
}

function unsubscribeRealtime() {
  if (state.channel) {
    try {
      getSupabase().removeChannel(state.channel);
    } catch (e) {
      /* canal ya cerrado */
    }
    state.channel = null;
  }
  setRealtimeStatus("connecting", "Conectando actualizaciones en tiempo real...");
}

function subscribeRealtime() {
  unsubscribeRealtime();

  let sb;
  try {
    sb = getSupabase();
  } catch (error) {
    setRealtimeStatus("error", "No se pudo iniciar el tiempo real: falta la conexiÃ³n con Supabase.");
    return;
  }

  const reload = debounce(() => loadOrders(), 400);

  const channel = sb
    .channel("admin-pedidos")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "pedidos" },
      (payload) => {
        const ref = (payload.new && payload.new.referencia) || "";
        showToast("Nuevo pedido recibido: " + (ref || "sin referencia"), "info", "Pedido nuevo");
        reload();
      }
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "pedidos" },
      () => reload()
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "envios" },
      () => reload()
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "envios" },
      () => reload()
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setRealtimeStatus("live", "En vivo - los pedidos nuevos aparecen automÃ¡ticamente.");
        loadOrders();
      } else if (status === "CHANNEL_ERROR") {
        setRealtimeStatus("error",
          "Error en el canal de tiempo real. Revisa que 'pedidos' y 'envios' estÃ©n en la " +
          "publicaciÃ³n supabase_realtime (ver sql/rls_admin.sql).");
      } else if (status === "TIMED_OUT") {
        setRealtimeStatus("error", "La conexiÃ³n de tiempo real expirÃ³. Usa Reintentar conexiÃ³n.");
      } else if (status === "CLOSED") {
        setRealtimeStatus("error", "La conexiÃ³n de tiempo real se cerrÃ³. Usa Reintentar conexiÃ³n.");
      } else {
        setRealtimeStatus("connecting", "Conectando actualizaciones en tiempo real...");
      }
    });

  state.channel = channel;
}

/* =========================================================
   PEDIDOS - detalle
   ========================================================= */

function buildOrderDetailHead(pedido, cliente, envio, pago) {
  const head = createEl("div", "ord-detail-head");
  const add = (label, value) => {
    const item = createEl("div");
    item.appendChild(createEl("div", "od-label", label));
    item.appendChild(createEl("div", "od-value", value));
    head.appendChild(item);
  };

  add("Cliente", (cliente && cliente.nombre) || "-");
  add("IdentificaciÃ³n", (cliente && cliente.identificacion) || "-");
  add("TelÃ©fono", (cliente && cliente.telefono) || "-");
  add("Tipo de entrega", isRecoge(pedido) ? "Recoge en tienda" : "Domicilio");
  add("Estado del pedido", estadoPedidoLabel(pedido.estado));
  add("Pago", ((pago && pago.metodo) || "Sin registro") + " - " + ((pago && pago.estado) || "-"));
  add(
    "DirecciÃ³n",
    isRecoge(pedido) ? "Recoge en tienda" : (envio && envio.direccion) || "Sin direcciÃ³n"
  );
  add("Notas", pedido.notas || "Ninguna");

  return head;
}

async function openOrderDetail(idPedido, options) {
  const opts = options || {};
  state.openOrderId = idPedido;
  const pedido = state.orders.find((p) => String(p.id_pedido) === String(idPedido));
  if (!pedido) return;

  clearPaymentImages();
  state.comprobanteFormOrderId = null;
  state.comprobanteMode = null;
  state.comprobanteGallery = [];
  state.comprobanteGalleryIndex = 0;
  state.comprobanteSignedUrls = [];
  setOrderTabUI("detalle");
  const comprobanteBody = document.getElementById("ordComprobanteBody");
  if (comprobanteBody) comprobanteBody.textContent = "";

  const cliente = getCliente(pedido);
  const envio = getEnvio(pedido);
  const pago = getPago(pedido);

  document.getElementById("ordModalTitle").textContent =
    "Pedido " + (pedido.referencia || pedido.id_pedido);
  document.getElementById("ordModalSubtitle").textContent =
    formatFecha(pedido.fecha) + (pedido.origen_whatsapp ? " - Origen: " + pedido.origen_whatsapp : "");

  const errBox = document.getElementById("ordModalError");
  errBox.classList.remove("visible");
  errBox.textContent = "";

  const body = document.getElementById("ordModalBody");
  body.textContent = "";
  const loading = createEl("div", "ord-loading");
  loading.appendChild(createEl("span", "spinner"));
  loading.appendChild(document.createTextNode(" Cargando productos del pedido..."));
  body.appendChild(loading);
  document.getElementById("orderModal").classList.add("active");

  const head = buildOrderDetailHead(pedido, cliente, envio, pago);

  try {
    let lineas = state.orderDetails[idPedido];

    if (!lineas) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from("detalle_pedido")
        .select(SELECT_DETALLE)
        .eq("id_pedido", idPedido);
      if (error) throw error;
      lineas = Array.isArray(data) ? data : [];
      state.orderDetails[idPedido] = lineas;
    }

    if (state.openOrderId !== idPedido) return;

    body.textContent = "";
    body.appendChild(head);

    if (!lineas.length) {
      body.appendChild(createEl("p", "envio-vacio", "Este pedido no tiene productos registrados."));
      if (opts.openComprobante && pedido.estado === "pendiente_pago") {
        showOrderTab("comprobante", { method: pagoMetodoFormValue(pedido) });
      }
      return;
    }

    const wrapper = createEl("div", "order-table-wrapper");
    const table = createEl("table", "ord-lines");

    const thead = createEl("thead");
    const headRow = createEl("tr");
    ["Producto", "Cant.", "Precio", "Subtotal"].forEach((label, index) => {
      const th = createEl("th", null, label);
      if (index > 0) th.style.textAlign = "right";
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = createEl("tbody");
    lineas.forEach((d) => {
      const prod = firstRel(d.productos);
      const nombre = (prod && prod.nombre) || "Producto eliminado";
      const ref = (prod && prod.referencia) || "";
      const cantidad = Number(d.cantidad || 0);
      const precio = Number(d.precio || 0);
      const subtotal = d.subtotal !== null && d.subtotal !== undefined
        ? Number(d.subtotal)
        : cantidad * precio;

      const tr = createEl("tr");
      const tdProducto = createEl("td");
      tdProducto.appendChild(createEl("strong", null, nombre));

      if (ref) {
        const small = createEl("small", null, "Ref. " + ref);
        small.style.color = "#6B7280";
        tdProducto.appendChild(document.createElement("br"));
        tdProducto.appendChild(small);
      }
      if (d.tono) {
        const small = createEl("small", null, "Tono: " + d.tono);
        small.style.color = "#6B7280";
        tdProducto.appendChild(document.createElement("br"));
        tdProducto.appendChild(small);
      }
      tr.appendChild(tdProducto);
      tr.appendChild(createEl("td", "num", cantidad));
      tr.appendChild(createEl("td", "num", formatPrecio(precio)));
      tr.appendChild(createEl("td", "num", formatPrecio(subtotal)));
      tbody.appendChild(tr);
    });

    const suma = lineas.reduce((acc, d) => {
      const cantidad = Number(d.cantidad || 0);
      const precio = Number(d.precio || 0);
      const subtotal = d.subtotal !== null && d.subtotal !== undefined
        ? Number(d.subtotal)
        : cantidad * precio;
      return acc + subtotal;
    }, 0);

    const totalRow = createEl("tr", "tot-row");
    totalRow.appendChild(createEl("td", null, "Total"));
    totalRow.appendChild(createEl("td"));
    totalRow.appendChild(createEl("td"));
    totalRow.appendChild(createEl("td", "num", formatPrecio(suma)));
    tbody.appendChild(totalRow);

    table.appendChild(tbody);
    wrapper.appendChild(table);
    body.appendChild(wrapper);

    const totalNote = createEl("p", null, "Total registrado en pedidos: " + formatPrecio(pedido.total));
    totalNote.style.fontSize = ".78rem";
    totalNote.style.color = "#6B7280";
    totalNote.style.marginTop = "10px";
    body.appendChild(totalNote);

    if (pedido.estado === "pendiente_pago") {
      const actions = createEl("div");
      actions.style.display = "flex";
      actions.style.gap = "10px";
      actions.style.flexWrap = "wrap";
      actions.style.marginTop = "14px";

      const cobro = esCobroPedido(pedido);
      const confirmar = createEl("button", "btn btn-primary btn-sm", cobro ? "Registrar cobro" : "Confirmar pago");
      confirmar.type = "button";
      confirmar.setAttribute("data-pago-action", "confirmar");
      confirmar.setAttribute("data-id", String(pedido.id_pedido));
      if (cobro) confirmar.setAttribute("data-metodo", "efectivo_contra_entrega");

      const liberar = createEl("button", "btn btn-secondary btn-sm", "Cancelar / Liberar reserva");
      liberar.type = "button";
      liberar.setAttribute("data-pago-action", "liberar");
      liberar.setAttribute("data-id", String(pedido.id_pedido));

      actions.appendChild(confirmar);
      actions.appendChild(liberar);
      body.appendChild(actions);

      if (opts.openComprobante) {
        showOrderTab("comprobante", { method: pagoMetodoFormValue(pedido) });
      }
    }
  } catch (error) {
    if (state.openOrderId !== idPedido) return;
    body.textContent = "";
    body.appendChild(head);
    const msg = translateError(error, "No se pudo cargar el detalle del pedido");
    errBox.textContent = msg;
    errBox.classList.add("visible");
  }
}

function closeOrderModal() {
  document.getElementById("orderModal").classList.remove("active");
  closeComprobanteLightbox();
  clearPaymentImages();
  state.openOrderId = null;
  state.comprobanteFormOrderId = null;
  state.comprobanteMode = null;
  state.comprobanteGallery = [];
  state.comprobanteGalleryIndex = 0;
  state.comprobanteSignedUrls = [];
  state.paymentSaving = false;
  setOrderTabUI("detalle");
  const body = document.getElementById("ordComprobanteBody");
  if (body) body.textContent = "";
}

function setOrderTabUI(tab) {
  const active = tab === "comprobante" ? "comprobante" : "detalle";
  state.orderTab = active;
  const detallePanel = document.getElementById("ordPanelDetalle");
  const comprobantePanel = document.getElementById("ordPanelComprobante");
  if (detallePanel) detallePanel.style.display = active === "detalle" ? "" : "none";
  if (comprobantePanel) comprobantePanel.style.display = active === "comprobante" ? "" : "none";
  document.querySelectorAll("#orderModalTabs [data-order-tab]").forEach((btn) => {
    const selected = btn.getAttribute("data-order-tab") === active;
    btn.classList.toggle("active", selected);
    btn.setAttribute("aria-selected", selected ? "true" : "false");
  });
  const modalBox = document.querySelector("#orderModal .order-modal-box");
  if (modalBox) modalBox.scrollTop = 0;
}

function showOrderTab(tab, options) {
  const target = tab === "comprobante" ? "comprobante" : "detalle";
  setOrderTabUI(target);
  if (target !== "comprobante") return;

  const pedido = getOpenOrderPedido();
  const cont = document.getElementById("ordComprobanteBody");
  if (!pedido || !cont) return;

  const comprobante = getComprobantePedido(pedido.id_pedido);
  if (comprobante) {
    renderComprobanteRecord(pedido, comprobante);
    return;
  }

  if (pedido.estado === "pendiente_pago") {
    const opts = options || {};
    const existing = document.getElementById("comprobanteForm");
    if (existing && state.comprobanteFormOrderId === String(pedido.id_pedido)) {
      if (opts.method) {
        const select = document.getElementById("compMetodo");
        if (select) select.value = opts.method;
        updateComprobanteMethodUI();
      }
      return;
    }
    renderComprobanteForm(pedido, opts.method);
    return;
  }

  renderComprobanteEmpty();
}

function renderComprobanteEmpty() {
  const cont = document.getElementById("ordComprobanteBody");
  if (!cont) return;
  cont.textContent = "";
  cont.appendChild(createEl("p", "envio-vacio", "Este pedido no tiene comprobante de pago registrado."));
}

/* =========================================================
   PEDIDOS - comprobante de pago (multi-imagen)
   ========================================================= */

let comprobanteImageSeq = 0;
let backupRequestSeq = 0;

function comprobanteIdValor(c) {
  return c ? (c.id_comprobante || c.id || c.comprobante_id || null) : null;
}

function comprobanteFormatBytesCO(bytes) {
  return formatBytes(bytes).replace(".", ",");
}

function clearPaymentImage() {
  clearPaymentImages();
}

function clearPaymentImages() {
  (state.paymentImages || []).forEach((item) => {
    if (item && item.url) {
      try { URL.revokeObjectURL(item.url); } catch (error) {}
    }
  });
  state.paymentImages = [];
  const list = document.getElementById("compImagesList");
  if (list) list.textContent = "";
  const preview = document.getElementById("compPreview");
  if (preview) preview.textContent = "";
  renderPaymentImages();
}

function comprobanteCupoDisponible() {
  if (state.comprobanteMode !== "append") return COMPROBANTE_MAX_IMAGES;
  const pedido = getOpenOrderPedido();
  const comprobante = pedido ? getComprobantePedido(pedido.id_pedido) : null;
  return Math.max(0, COMPROBANTE_MAX_IMAGES - comprobanteImagenesCount(comprobante));
}

function renderPaymentImages() {
  const list = document.getElementById("compImagesList");
  const count = document.getElementById("compImagesCount");
  if (count) count.textContent = state.paymentImages.length + " / " + comprobanteCupoDisponible();
  if (!list) return;

  list.textContent = "";
  state.paymentImages.forEach((item, index) => {
    const row = createEl("div", "comp-image-item");

    const thumb = createEl("img", "comp-image-thumb");
    thumb.alt = item.name || ("Imagen " + (index + 1));
    if (item.url) thumb.src = item.url;
    row.appendChild(thumb);

    const meta = createEl("div", "comp-image-meta");
    meta.appendChild(createEl("div", "comp-image-name", item.name || ("Imagen " + (index + 1))));
    const antes = item.originalSize !== null && item.originalSize !== undefined
      ? comprobanteFormatBytesCO(item.originalSize)
      : "-";
    const despuesBytes = item.blob ? item.blob.size : item.size;
    const despues = despuesBytes !== null && despuesBytes !== undefined
      ? comprobanteFormatBytesCO(despuesBytes)
      : "-";
    meta.appendChild(createEl("div", "comp-image-size", antes + " \u2192 " + despues));

    let statusText = "Lista para subir";
    let statusClass = "";
    if (item.status === "uploading") {
      statusText = "Subiendo...";
      statusClass = " up";
    } else if (item.status === "uploaded") {
      statusText = "Subida \u2713";
      statusClass = " ok";
    } else if (item.status === "error") {
      statusText = item.error || "Error";
      statusClass = " err";
    }
    meta.appendChild(createEl("div", "comp-image-status" + statusClass, statusText));
    row.appendChild(meta);

    const remove = createEl("button", "comp-image-remove", "Quitar");
    remove.type = "button";
    remove.setAttribute("data-comp-action", "remove-image");
    remove.setAttribute("data-image-key", String(item.key));
    remove.disabled = state.paymentSaving || item.status === "uploading";
    row.appendChild(remove);

    list.appendChild(row);
  });
}

function buildComprobanteImagesGroup(esObligatoria) {
  const group = createEl("div", "form-group");
  group.id = "compImagenGroup";

  const head = createEl("div", "comp-images-head");
  const label = createEl("label", null, esObligatoria ? "Imágenes del comprobante *" : "Imágenes del comprobante (opcional)");
  label.id = "compImagesLabel";
  head.appendChild(label);
  const count = createEl("span", "comp-images-count", "0 / " + comprobanteCupoDisponible());
  count.id = "compImagesCount";
  head.appendChild(count);
  group.appendChild(head);

  const dropzone = createEl("div", "comp-dropzone");
  dropzone.id = "compDropzone";
  dropzone.setAttribute("role", "button");
  dropzone.setAttribute("tabindex", "0");
  dropzone.setAttribute("data-comp-action", "pick-image");
  dropzone.appendChild(createEl("span", "comp-drop-title", "Arrastra las imágenes, elige archivos o pega con Ctrl + V"));
  dropzone.appendChild(createEl("span", "comp-drop-sub", "JPG, PNG o WebP"));

  const fileInput = createEl("input");
  fileInput.type = "file";
  fileInput.id = "compImagenInput";
  fileInput.accept = "image/jpeg,image/png,image/webp";
  fileInput.multiple = true;
  fileInput.hidden = true;
  dropzone.appendChild(fileInput);
  group.appendChild(dropzone);

  const list = createEl("div", "comp-images-list");
  list.id = "compImagesList";
  group.appendChild(list);

  const imagenError = createEl("span", "error-msg", esObligatoria ? "Agrega al menos una imagen del comprobante." : "");
  imagenError.id = "compImagenError";
  group.appendChild(imagenError);
  group.appendChild(createEl("span", "field-help", "Hasta 10 imágenes. Formatos: JPG, PNG o WebP. Máximo 5 MB por imagen después de comprimir."));

  return group;
}


function renderComprobanteRecord(pedido, comprobante) {
  const cont = document.getElementById("ordComprobanteBody");
  if (!cont) return;
  cont.textContent = "";
  state.comprobanteMode = null;
  state.comprobanteGallery = [];
  state.comprobanteGalleryIndex = 0;
  state.comprobanteSignedUrls = [];

  const metodo = comprobanteMetodoValor(comprobante);
  const esEfectivo = isCashMetodo(metodo);
  const wrap = createEl("div", "comp-record");
  wrap.appendChild(createEl("h3", null, "Comprobante de pago"));

  const grid = createEl("div", "comp-record-grid");
  const add = (label, value) => {
    const item = createEl("div", "comp-record-item");
    item.appendChild(createEl("div", "od-label", label));
    item.appendChild(createEl("div", "od-value", value));
    grid.appendChild(item);
  };
  add("Método", metodoComprobanteLabel(metodo));
  add(esEfectivo ? "Quién recibió el dinero" : "Quién realizó el pago", comprobantePagadorValor(comprobante) || "-");
  const monto = comprobanteMontoValor(comprobante);
  add("Monto", monto === null ? "-" : formatPrecio(monto));
  add("Fecha y hora", fmtFecha(comprobanteFechaValor(comprobante)));
  add(
    "Registrado por",
    comprobanteRegistradoPorValor(comprobante) || (state.user && state.user.email) || "-"
  );
  wrap.appendChild(grid);

  const notaBox = createEl("div", "comp-record-note");
  notaBox.appendChild(createEl("div", "od-label", "Nota"));
  notaBox.appendChild(createEl("div", "od-value", comprobanteNotaValor(comprobante) || "Sin nota"));
  wrap.appendChild(notaBox);

  const paths = comprobanteImagenesValor(comprobante);
  if (!paths.length) {
    wrap.appendChild(createEl("p", "envio-vacio", "Sin imagen adjunta."));
  } else {
    const imageBox = createEl("div", "comp-record-image");
    const imageHead = createEl("div", "comp-images-head");
    imageHead.appendChild(createEl("div", "od-label", "Imágenes (" + paths.length + " de " + COMPROBANTE_MAX_IMAGES + ")"));
    imageBox.appendChild(imageHead);

    const hint = createEl("div", "field-help", "Cargando imágenes...");
    imageBox.appendChild(hint);

    const gallery = createEl("div", "comp-gallery");
    gallery.id = "compGallery";
    imageBox.appendChild(gallery);

    const actions = createEl("div", "comp-gallery-actions");
    const addMore = createEl("button", "btn btn-secondary btn-sm comp-add-more", "Agregar más imágenes");
    addMore.type = "button";
    addMore.setAttribute("data-comp-action", "add-more");
    addMore.disabled = paths.length >= COMPROBANTE_MAX_IMAGES;
    if (addMore.disabled) addMore.title = "Máximo 10 imágenes";
    actions.appendChild(addMore);
    imageBox.appendChild(actions);

    wrap.appendChild(imageBox);
    loadComprobanteGallery(paths, gallery, hint);
  }

  cont.appendChild(wrap);
}

async function loadComprobanteGallery(paths, gallery, hint) {
  state.comprobanteGallery = paths.slice();
  state.comprobanteSignedUrls = [];
  state.comprobanteGalleryIndex = 0;

  try {
    const storage = getSupabase().storage.from(COMPROBANTE_BUCKET);
    let entries = [];

    if (typeof storage.createSignedUrls === "function") {
      const { data, error } = await storage.createSignedUrls(paths, 300);
      if (error) throw error;
      entries = (Array.isArray(data) ? data : []).map((entry, index) => ({
        path: (entry && entry.path) || paths[index],
        signedUrl: entry && entry.signedUrl,
        error: entry && entry.error
      }));
    } else {
      entries = await Promise.all(paths.map(async (path) => {
        try {
          const { data, error } = await storage.createSignedUrl(path, 300);
          if (error) throw error;
          return { path, signedUrl: data && data.signedUrl };
        } catch (error) {
          return { path, error };
        }
      }));
    }

    const valid = entries.filter((entry) => entry && entry.signedUrl);
    if (!gallery.isConnected) return;
    if (!valid.length) throw new Error("No se pudieron generar los enlaces de las imágenes.");

    state.comprobanteGallery = valid.map((entry) => entry.path);
    state.comprobanteSignedUrls = valid;
    gallery.textContent = "";
    valid.forEach((entry, index) => {
      const btn = createEl("button", "comp-gallery-item");
      btn.type = "button";
      btn.setAttribute("data-comp-action", "view-image");
      btn.setAttribute("data-index", String(index));
      btn.title = "Ver imagen " + (index + 1);
      const img = createEl("img");
      img.src = entry.signedUrl;
      img.alt = "Comprobante " + (index + 1);
      btn.appendChild(img);
      gallery.appendChild(btn);
    });
    hint.textContent = valid.length + (valid.length === 1 ? " imagen disponible." : " imágenes disponibles.") +
      " Toca una imagen para verla en grande.";
    hint.classList.remove("is-error");
  } catch (error) {
    if (!hint.isConnected) return;
    hint.classList.add("is-error");
    hint.textContent = supabaseErrorMessage(error, "No se pudieron cargar las imágenes del comprobante.");
  }
}

function showComprobanteLightboxIndex() {
  const entries = state.comprobanteSignedUrls || [];
  if (!entries.length) return;
  let index = Number(state.comprobanteGalleryIndex) || 0;
  if (index < 0) index = 0;
  if (index >= entries.length) index = entries.length - 1;
  state.comprobanteGalleryIndex = index;

  const entry = entries[index];
  const img = document.getElementById("comprobanteLightboxImg");
  if (!img || !entry || !entry.signedUrl) return;
  img.src = entry.signedUrl;

  const counter = document.getElementById("comprobanteLightboxCounter");
  if (counter) counter.textContent = (index + 1) + " / " + entries.length;

  const mostrar = entries.length > 1;
  const prev = document.getElementById("comprobanteLightboxPrev");
  const next = document.getElementById("comprobanteLightboxNext");
  if (prev) prev.style.display = mostrar ? "" : "none";
  if (next) next.style.display = mostrar ? "" : "none";
}

function openComprobanteLightbox(index) {
  const overlay = document.getElementById("comprobanteLightbox");
  if (!overlay || !state.comprobanteSignedUrls.length) return;
  state.comprobanteGalleryIndex = Number(index) || 0;
  showComprobanteLightboxIndex();
  overlay.classList.add("active");
}

function moveComprobanteLightbox(delta) {
  const entries = state.comprobanteSignedUrls || [];
  if (entries.length < 2) return;
  let index = (Number(state.comprobanteGalleryIndex) || 0) + delta;
  if (index < 0) index = entries.length - 1;
  if (index >= entries.length) index = 0;
  state.comprobanteGalleryIndex = index;
  showComprobanteLightboxIndex();
}

function closeComprobanteLightbox() {
  const overlay = document.getElementById("comprobanteLightbox");
  const img = document.getElementById("comprobanteLightboxImg");
  const counter = document.getElementById("comprobanteLightboxCounter");
  if (overlay) overlay.classList.remove("active");
  if (img) img.removeAttribute("src");
  if (counter) counter.textContent = "";
  state.comprobanteGalleryIndex = 0;
}

function setComprobanteFieldError(inputId, message) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const group = input.closest(".form-group");
  if (!group) return;
  group.classList.add("error");
  const errorEl = group.querySelector(".error-msg");
  if (errorEl && message) errorEl.textContent = message;
}

function setComprobanteImageError(message) {
  const group = document.getElementById("compImagenGroup");
  if (!group) return;
  group.classList.add("error");
  const errorEl = document.getElementById("compImagenError");
  if (errorEl && message) errorEl.textContent = message;
}

function resetComprobanteErrors() {
  const form = document.getElementById("comprobanteForm");
  if (!form) return;
  form.querySelectorAll(".form-group").forEach((group) => group.classList.remove("error"));
  const formError = document.getElementById("compFormError");
  if (formError) {
    formError.textContent = "";
    formError.classList.remove("visible");
  }
}

function showComprobanteFormError(message) {
  const formError = document.getElementById("compFormError");
  if (!formError) return;
  formError.textContent = message;
  formError.classList.add("visible");
}

function renderComprobanteForm(pedido, metodoOverride) {
  const cont = document.getElementById("ordComprobanteBody");
  if (!cont) return;
  clearPaymentImages();
  state.comprobanteMode = "create";
  state.comprobanteFormOrderId = String(pedido.id_pedido);
  cont.textContent = "";

  const cliente = getCliente(pedido);
  const form = createEl("form", "comprobante-form");
  form.id = "comprobanteForm";
  form.setAttribute("novalidate", "novalidate");

  let group = createEl("div", "form-group");
  const metodoLabel = createEl("label", null, "Método de pago *");
  metodoLabel.setAttribute("for", "compMetodo");
  group.appendChild(metodoLabel);
  const metodoSelect = createEl("select");
  metodoSelect.id = "compMetodo";
  COMPROBANTE_METODOS.forEach((metodo) => {
    const option = createEl("option", null, metodo.label);
    option.value = metodo.value;
    metodoSelect.appendChild(option);
  });
  const inicial = metodoOverride || pagoMetodoFormValue(pedido);
  metodoSelect.value = COMPROBANTE_METODOS.some((m) => m.value === inicial) ? inicial : "transferencia";
  group.appendChild(metodoSelect);
  group.appendChild(createEl("span", "error-msg", "Selecciona un método de pago."));
  form.appendChild(group);

  form.appendChild(buildComprobanteImagesGroup(!isCashMetodo(metodoSelect.value)));

  group = createEl("div", "form-group");
  const pagadorLabel = createEl("label", null, "Quién realizó el pago *");
  pagadorLabel.id = "compPagadorLabel";
  pagadorLabel.setAttribute("for", "compPagador");
  group.appendChild(pagadorLabel);
  const pagadorInput = createEl("input");
  pagadorInput.type = "text";
  pagadorInput.id = "compPagador";
  pagadorInput.maxLength = 120;
  pagadorInput.value = (cliente && cliente.nombre) || "";
  group.appendChild(pagadorInput);
  group.appendChild(createEl("span", "error-msg", "Escribe entre 2 y 120 caracteres."));
  form.appendChild(group);

  group = createEl("div", "form-group");
  const fechaLabel = createEl("label", null, "Fecha y hora del pago *");
  fechaLabel.setAttribute("for", "compFecha");
  group.appendChild(fechaLabel);
  const fechaInput = createEl("input");
  fechaInput.type = "datetime-local";
  fechaInput.id = "compFecha";
  fechaInput.value = nowBogotaInputValue();
  group.appendChild(fechaInput);
  group.appendChild(createEl("span", "error-msg", "Ingresa la fecha y hora del pago."));
  form.appendChild(group);

  group = createEl("div", "form-group");
  const montoLabel = createEl("label", null, "Monto recibido *");
  montoLabel.setAttribute("for", "compMonto");
  group.appendChild(montoLabel);
  const montoInput = createEl("input");
  montoInput.type = "number";
  montoInput.id = "compMonto";
  montoInput.min = "0";
  montoInput.step = "any";
  montoInput.value = pedido.total !== null && pedido.total !== undefined ? String(pedido.total) : "";
  group.appendChild(montoInput);
  const warning = createEl("div", "comp-warning");
  warning.id = "compMontoWarning";
  warning.hidden = true;
  group.appendChild(warning);
  group.appendChild(createEl("span", "error-msg", "Ingresa el monto recibido."));
  form.appendChild(group);

  group = createEl("div", "form-group");
  const notaLabel = createEl("label", null, "Nota (opcional)");
  notaLabel.setAttribute("for", "compNota");
  group.appendChild(notaLabel);
  const notaInput = createEl("textarea");
  notaInput.id = "compNota";
  notaInput.maxLength = 500;
  notaInput.rows = 3;
  group.appendChild(notaInput);
  const notaCounter = createEl("div", "comp-counter", "0 / 500");
  notaCounter.id = "compNotaCounter";
  group.appendChild(notaCounter);
  group.appendChild(createEl("span", "error-msg", "La nota no puede superar 500 caracteres."));
  form.appendChild(group);

  form.appendChild(createEl("p", "comp-help", "Al confirmar se descuenta el stock reservado"));

  const formError = createEl("div", "modal-error");
  formError.id = "compFormError";
  formError.setAttribute("role", "alert");
  form.appendChild(formError);

  const actions = createEl("div", "modal-actions");
  const cancel = createEl("button", "btn btn-secondary", "Cancelar");
  cancel.type = "button";
  cancel.setAttribute("data-comp-action", "cancel");
  const submit = createEl("button", "btn btn-primary", "Guardar comprobante y confirmar pago");
  submit.type = "submit";
  submit.id = "compSubmitBtn";
  actions.appendChild(cancel);
  actions.appendChild(submit);
  form.appendChild(actions);

  cont.appendChild(form);
  updateComprobanteMethodUI();
  updateMontoWarning();
  updateNotaCounter();
  renderPaymentImages();
}

function renderComprobanteAppendForm(pedido, comprobante) {
  const cont = document.getElementById("ordComprobanteBody");
  if (!cont) return;
  clearPaymentImages();
  state.comprobanteMode = "append";
  state.comprobanteFormOrderId = String(pedido.id_pedido);
  cont.textContent = "";

  const form = createEl("form", "comprobante-form");
  form.id = "comprobanteForm";
  form.setAttribute("novalidate", "novalidate");

  form.appendChild(createEl("h3", null, "Agregar más imágenes"));
  const existentes = comprobanteImagenesCount(comprobante);
  form.appendChild(createEl(
    "p",
    "field-help",
    "Este comprobante ya tiene " + existentes + " " + (existentes === 1 ? "imagen" : "imágenes") +
    ". Puedes agregar hasta " + Math.max(0, COMPROBANTE_MAX_IMAGES - existentes) + " más."
  ));

  form.appendChild(buildComprobanteImagesGroup(true));

  const formError = createEl("div", "modal-error");
  formError.id = "compFormError";
  formError.setAttribute("role", "alert");
  form.appendChild(formError);

  const actions = createEl("div", "modal-actions");
  const cancel = createEl("button", "btn btn-secondary", "Volver");
  cancel.type = "button";
  cancel.setAttribute("data-comp-action", "back-record");
  const submit = createEl("button", "btn btn-primary", "Guardar imágenes");
  submit.type = "submit";
  submit.id = "compSubmitBtn";
  actions.appendChild(cancel);
  actions.appendChild(submit);
  form.appendChild(actions);

  cont.appendChild(form);
  renderPaymentImages();
}

function updateComprobanteMethodUI() {
  const select = document.getElementById("compMetodo");
  if (!select) return;
  const esEfectivo = isCashMetodo(select.value);
  const label = document.getElementById("compPagadorLabel");
  if (label) {
    label.textContent = esEfectivo ? "Quién recibió el dinero *" : "Quién realizó el pago *";
  }
  const imagesLabel = document.getElementById("compImagesLabel");
  if (imagesLabel) {
    imagesLabel.textContent = esEfectivo
      ? "Imágenes del comprobante (opcional)"
      : "Imágenes del comprobante *";
  }
  const imagesError = document.getElementById("compImagenError");
  if (imagesError) {
    imagesError.textContent = esEfectivo ? "" : "Agrega al menos una imagen del comprobante.";
  }
  const group = document.getElementById("compImagenGroup");
  if (group && esEfectivo) group.classList.remove("error");
}

function updateMontoWarning() {
  const input = document.getElementById("compMonto");
  const warning = document.getElementById("compMontoWarning");
  if (!input || !warning) return;
  const pedido = getOpenOrderPedido();
  const total = pedido ? Number(pedido.total) : NaN;
  const monto = Number(input.value);
  const mostrar = input.value !== "" && isFinite(monto) && isFinite(total) && monto !== total;
  warning.hidden = !mostrar;
  warning.textContent = mostrar
    ? "El monto no coincide con el total del pedido (" + formatPrecio(total) + ")"
    : "";
}

function updateNotaCounter() {
  const input = document.getElementById("compNota");
  const counter = document.getElementById("compNotaCounter");
  if (!input || !counter) return;
  counter.textContent = input.value.length + " / 500";
}

function validateComprobanteImageSelection(esEfectivo) {
  if (!esEfectivo && !state.paymentImages.length) {
    setComprobanteImageError("Agrega al menos una imagen del comprobante.");
    return false;
  }
  if (state.paymentImages.length > comprobanteCupoDisponible()) {
    setComprobanteImageError("Máximo 10 imágenes");
    return false;
  }
  return true;
}

function validateComprobanteForm() {
  resetComprobanteErrors();
  const pedido = getOpenOrderPedido();
  if (!pedido) return { ok: false };

  if (state.comprobanteMode === "append") {
    if (!validateComprobanteImageSelection(false)) return { ok: false };
    return { ok: true, esEfectivo: false, metodo: "", pagador: "", fechaIso: null, monto: null, nota: "" };
  }

  const metodo = document.getElementById("compMetodo")?.value || "";
  const esEfectivo = isCashMetodo(metodo);
  let ok = true;

  if (!COMPROBANTE_METODOS.some((m) => m.value === metodo)) {
    setComprobanteFieldError("compMetodo", "Selecciona un método de pago.");
    ok = false;
  }

  if (!validateComprobanteImageSelection(esEfectivo)) {
    ok = false;
  }

  const pagador = (document.getElementById("compPagador")?.value || "").trim();
  if (pagador.length < 2 || pagador.length > 120) {
    setComprobanteFieldError("compPagador", "Escribe entre 2 y 120 caracteres.");
    ok = false;
  }

  const fechaInput = document.getElementById("compFecha");
  const fechaIso = bogotaLocalToIso(fechaInput ? fechaInput.value : "");
  if (!fechaIso) {
    setComprobanteFieldError("compFecha", "Ingresa la fecha y hora del pago.");
    ok = false;
  } else {
    const fechaMs = Date.parse(fechaIso);
    if (isNaN(fechaMs)) {
      setComprobanteFieldError("compFecha", "Ingresa una fecha y hora válidas.");
      ok = false;
    } else if (fechaMs > Date.now() + 5 * 60 * 1000) {
      setComprobanteFieldError("compFecha", "La fecha no puede ser futura.");
      ok = false;
    }
  }

  const montoInput = document.getElementById("compMonto");
  const montoRaw = montoInput ? montoInput.value : "";
  const monto = Number(montoRaw);
  if (montoRaw === "" || !isFinite(monto) || monto < 0) {
    setComprobanteFieldError("compMonto", "Ingresa el monto recibido.");
    ok = false;
  }

  const nota = (document.getElementById("compNota")?.value || "").trim();
  if (nota.length > 500) {
    setComprobanteFieldError("compNota", "La nota no puede superar 500 caracteres.");
    ok = false;
  }

  if (!ok) return { ok: false };
  return { ok: true, metodo, pagador, fechaIso, monto, nota, esEfectivo };
}

function compressComprobanteImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.addEventListener("load", () => {
      URL.revokeObjectURL(url);
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        reject(new Error("No se pudo leer la imagen."));
        return;
      }
      const scale = Math.min(1, COMPROBANTE_MAX_WIDTH / width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("No se pudo procesar la imagen."));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("No se pudo comprimir la imagen."));
        },
        "image/webp",
        COMPROBANTE_QUALITY
      );
    });
    img.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer la imagen."));
    });
    img.src = url;
  });
}

async function handleComprobanteImageFiles(files) {
  const incoming = Array.from(files || []).filter(Boolean);
  if (!incoming.length) return;

  const group = document.getElementById("compImagenGroup");
  if (group) group.classList.remove("error");

  for (const file of incoming) {
    if (state.paymentImages.length >= comprobanteCupoDisponible()) {
      setComprobanteImageError("Máximo 10 imágenes");
      break;
    }

    const type = String(file.type || "").toLowerCase();
    const name = String(file.name || "");
    const permitido =
      /^image\/(jpeg|jpg|pjpeg|png|webp)$/i.test(type) ||
      (!type && /\.(jpe?g|png|webp)$/i.test(name));
    if (!permitido) {
      setComprobanteImageError("Usa imágenes en JPG, PNG o WebP.");
      continue;
    }

    try {
      const blob = await compressComprobanteImage(file);
      if (blob.size > COMPROBANTE_MAX_BYTES) {
        setComprobanteImageError("La imagen supera los 5 MB. Usa una imagen más liviana.");
        continue;
      }
      if (state.paymentImages.length >= comprobanteCupoDisponible()) {
        setComprobanteImageError("Máximo 10 imágenes");
        break;
      }

      comprobanteImageSeq += 1;
      state.paymentImages.push({
        key: "img-" + comprobanteImageSeq,
        name: name || ("Imagen " + comprobanteImageSeq),
        originalSize: file.size,
        size: blob.size,
        blob,
        url: URL.createObjectURL(blob),
        status: "ready",
        path: null,
        error: ""
      });
      renderPaymentImages();
    } catch (error) {
      setComprobanteImageError("No se pudo procesar la imagen. Intenta con otra.");
    }
  }
}

function handleComprobanteImageFile(file) {
  if (file) handleComprobanteImageFiles([file]);
}

function removePaymentImage(key) {
  const index = state.paymentImages.findIndex((item) => String(item.key) === String(key));
  if (index < 0) return;
  const item = state.paymentImages[index];
  if (item && item.url) {
    try { URL.revokeObjectURL(item.url); } catch (error) {}
  }
  state.paymentImages.splice(index, 1);
  renderPaymentImages();
}

async function uploadPaymentImages(items, idPedido) {
  const sb = getSupabase();
  const base = Date.now();
  const pending = items.filter((item) => item.status !== "uploaded" && item.blob);
  for (let i = 0; i < pending.length; i += 3) {
    const batch = pending.slice(i, i + 3);
    await Promise.all(batch.map(async (item) => {
      const index = state.paymentImages.indexOf(item);
      item.status = "uploading";
      item.error = "";
      renderPaymentImages();

      const path = String(idPedido) + "/" + base + "-" + (index + 1) + ".webp";
      try {
        const { error } = await sb
          .storage
          .from(COMPROBANTE_BUCKET)
          .upload(path, item.blob, { contentType: "image/webp", upsert: false });
        if (error) throw error;
        item.status = "uploaded";
        item.path = path;
      } catch (error) {
        item.status = "error";
        item.path = null;
        item.error = supabaseErrorMessage(error, "Error al subir");
      }
      renderPaymentImages();
    }));
  }
}

async function handleComprobanteSubmit() {
  if (state.paymentSaving) return;
  const pedido = getOpenOrderPedido();
  if (!pedido) return;

  const esAppend = state.comprobanteMode === "append";
  if (!esAppend && pedido.estado !== "pendiente_pago") {
    showToast("Este pedido ya no está pendiente de pago.", "error");
    return;
  }

  const datos = validateComprobanteForm();
  if (!datos.ok) return;

  const btn = document.getElementById("compSubmitBtn");
  state.paymentSaving = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = esAppend ? "Subiendo imágenes..." : "Guardando comprobante...";
  }

  try {
    const sb = getSupabase();
    await uploadPaymentImages(state.paymentImages, pedido.id_pedido);

    const fallidas = state.paymentImages.filter((item) => item.status === "error");
    if (fallidas.length) {
      showComprobanteFormError(
        "No se pudieron subir todas las imágenes (" + fallidas.length + "). " +
        "Vuelve a intentarlo; las que ya dicen Subida ✓ no se suben otra vez."
      );
      return;
    }

    const paths = state.paymentImages.map((item) => item.path).filter(Boolean);

    if (esAppend) {
      const comprobante = getComprobantePedido(pedido.id_pedido);
      const idComprobante = comprobanteIdValor(comprobante);
      if (!idComprobante) throw new Error("No se encontró el comprobante para agregar las imágenes.");

      const { error } = await sb.rpc("agregar_imagenes_comprobante", {
        p_id_comprobante: Number(idComprobante),
        p_imagenes: paths
      });
      if (error) throw new Error(supabaseErrorMessage(error, "No se pudieron agregar las imágenes."));

      state.comprobanteMode = null;
      state.backup.summary = null;
      clearPaymentImages();
      await loadOrders();
      showOrderTab("comprobante");
      if (state.view === "pedidos") refreshBackupSummary();
      showToast("Imágenes agregadas al comprobante ✓.", "success");
      return;
    }

    const { error } = await sb.rpc("confirmar_pago_con_comprobante", {
      p_id_pedido: Number(pedido.id_pedido),
      p_metodo: datos.metodo,
      p_pagador: datos.pagador,
      p_monto: datos.monto,
      p_fecha: datos.fechaIso,
      p_imagenes: paths,
      p_nota: datos.nota || null
    });

    if (error) {
      if (String(error.code || "") === "23505") {
        throw new Error("Este pedido ya tiene un comprobante");
      }
      throw new Error(supabaseErrorMessage(error, "No se pudo confirmar el pago."));
    }

    if (datos.metodo === "efectivo_contra_entrega") {
      const envio = getEnvio(pedido);
      if (envio && envio.estado !== "entregado") {
        await updateEnvioEstado(pedido.id_pedido, { value: "entregado", disabled: false });
      }
    }

    state.backup.summary = null;
    closeOrderModal();
    showToast("Comprobante guardado ✓. Ya puedes borrar los originales de tu computador.", "success");
    await loadOrders();
    if (state.view === "pedidos") refreshBackupSummary();
  } catch (error) {
    const mensaje = supabaseErrorMessage(error, "No se pudo confirmar el pago.");
    showComprobanteFormError(mensaje);
    showToast(mensaje, "error", "Error al confirmar el pago");
  } finally {
    state.paymentSaving = false;
    if (btn && btn.isConnected) {
      const hayErrores = state.paymentImages.some((item) => item.status === "error");
      btn.disabled = false;
      btn.textContent = hayErrores
        ? "Reintentar imágenes fallidas"
        : (esAppend ? "Guardar imágenes" : "Guardar comprobante y confirmar pago");
    }
  }
}

function startComprobanteAppend(pedido, comprobante) {
  const total = comprobanteImagenesCount(comprobante);
  if (total >= COMPROBANTE_MAX_IMAGES) {
    showToast("Máximo 10 imágenes", "info");
    return;
  }
  renderComprobanteAppendForm(pedido, comprobante);
}

function handleComprobanteAction(element) {
  const action = element.getAttribute("data-comp-action");
  if (action === "pick-image") {
    const input = document.getElementById("compImagenInput");
    if (input) input.click();
  } else if (action === "cancel") {
    showOrderTab("detalle");
  } else if (action === "back-record") {
    state.comprobanteMode = null;
    clearPaymentImages();
    showOrderTab("comprobante");
  } else if (action === "view-image") {
    openComprobanteLightbox(Number(element.getAttribute("data-index") || 0));
  } else if (action === "remove-image") {
    removePaymentImage(element.getAttribute("data-image-key"));
  } else if (action === "add-more") {
    const pedido = getOpenOrderPedido();
    const comprobante = pedido ? getComprobantePedido(pedido.id_pedido) : null;
    if (pedido && comprobante) startComprobanteAppend(pedido, comprobante);
  }
}

function handleOrderModalChange(event) {
  const target = event.target;
  if (target.id === "compMetodo") {
    updateComprobanteMethodUI();
  } else if (target.id === "compImagenInput") {
    const files = target.files ? Array.from(target.files) : [];
    if (files.length) handleComprobanteImageFiles(files);
    target.value = "";
  }
}

function handleOrderModalInput(event) {
  if (event.target.id === "compMonto") updateMontoWarning();
  if (event.target.id === "compNota") updateNotaCounter();
}

function handleOrderModalSubmit(event) {
  if (event.target.id !== "comprobanteForm") return;
  event.preventDefault();
  handleComprobanteSubmit();
}

function handleComprobanteDragOver(event) {
  if (!event.target.closest("#compDropzone")) return;
  event.preventDefault();
  const dropzone = document.getElementById("compDropzone");
  if (dropzone) dropzone.classList.add("is-dragging");
}

function handleComprobanteDragLeave(event) {
  if (!event.target.closest("#compDropzone")) return;
  const dropzone = document.getElementById("compDropzone");
  if (dropzone) dropzone.classList.remove("is-dragging");
}

function handleComprobanteDrop(event) {
  if (!event.target.closest("#compDropzone")) return;
  event.preventDefault();
  const dropzone = document.getElementById("compDropzone");
  if (dropzone) dropzone.classList.remove("is-dragging");
  const files = event.dataTransfer && event.dataTransfer.files
    ? Array.from(event.dataTransfer.files)
    : [];
  if (files.length) handleComprobanteImageFiles(files);
}

function handleComprobantePaste(event) {
  const panel = document.getElementById("ordPanelComprobante");
  if (!panel || panel.style.display === "none") return;
  const form = document.getElementById("comprobanteForm");
  if (!form) return;

  const items = (event.clipboardData && event.clipboardData.items) || [];
  const files = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type && item.type.indexOf("image/") === 0) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length) {
    event.preventDefault();
    handleComprobanteImageFiles(files);
  }
}

/* =========================================================
   RESPALDO DE COMPROBANTES
   ========================================================= */

function backupTodayValue() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const map = {};
  parts.forEach((part) => { map[part.type] = part.value; });
  return map.year + "-" + map.month + "-" + map.day;
}

function initBackupDates() {
  const hoy = backupTodayValue();
  const desde = document.getElementById("backupDesde");
  const hasta = document.getElementById("backupHasta");
  if (desde && !desde.value) desde.value = hoy.slice(0, 8) + "01";
  if (hasta && !hasta.value) hasta.value = hoy;
}

function setBackupSummary(message) {
  const el = document.getElementById("backupSummary");
  if (el) el.textContent = message;
}

function setBackupProgress(message) {
  const el = document.getElementById("backupProgress");
  if (el) el.textContent = message || "";
}

function setBackupError(message) {
  const el = document.getElementById("backupError");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("visible", !!message);
}

function readBackupRange() {
  const desde = (document.getElementById("backupDesde")?.value || "").trim();
  const hasta = (document.getElementById("backupHasta")?.value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
    return { ok: false, message: "Selecciona las fechas Desde y Hasta." };
  }
  if (desde > hasta) {
    return { ok: false, message: "La fecha Desde no puede ser mayor que la fecha Hasta." };
  }
  return {
    ok: true,
    desde,
    hasta,
    start: desde + "T00:00:00-05:00",
    end: hasta + "T23:59:59-05:00"
  };
}

function backupReferencia(comprobante) {
  const relacion = firstRel(comprobante && comprobante.pedidos);
  if (relacion && relacion.referencia) return String(relacion.referencia);
  if (comprobante && comprobante.referencia) return String(comprobante.referencia);
  const id = comprobante ? comprobante.id_pedido : null;
  const pedido = state.orders.find((p) => String(p.id_pedido) === String(id));
  return (pedido && pedido.referencia) || ("pedido-" + String(id || "sin-id"));
}

function backupMonthBogota(fecha) {
  const date = new Date(fecha);
  if (!isNaN(date.getTime())) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit"
    }).formatToParts(date);
    const map = {};
    parts.forEach((part) => { map[part.type] = part.value; });
    return map.year + "-" + map.month;
  }
  const raw = String(fecha || "").slice(0, 7);
  return /^\d{4}-\d{2}$/.test(raw) ? raw : backupTodayValue().slice(0, 7);
}

function safeZipSegment(value, fallback) {
  const clean = String(value || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+$/, "");
  return clean || fallback || "sin-dato";
}

function csvCell(value) {
  return '"' + String(value === null || value === undefined ? "" : value).replace(/"/g, '""') + '"';
}

function buildBackupCsv(items) {
  const rows = [];
  rows.push([
    "Fecha y hora (Colombia)",
    "ID pedido",
    "Referencia",
    "Método",
    "Quién pagó o recibió",
    "Monto",
    "Cantidad de imágenes",
    "Nota"
  ]);
  items.forEach((comprobante) => {
    const monto = comprobanteMontoValor(comprobante);
    rows.push([
      fmtFechaCO(comprobanteFechaValor(comprobante)),
      comprobante.id_pedido,
      backupReferencia(comprobante),
      metodoComprobanteLabel(comprobanteMetodoValor(comprobante)),
      comprobantePagadorValor(comprobante),
      monto === null ? "" : monto,
      comprobanteImagenesCount(comprobante),
      comprobanteNotaValor(comprobante)
    ]);
  });
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

async function queryBackupComprobantes(range) {
  const sb = getSupabase();
  const pageSize = 1000;
  let offset = 0;
  const items = [];

  while (true) {
    const run = (select) => sb
      .from("comprobantes_pago")
      .select(select)
      .eq("anulado", false)
      .gte("fecha_pago", range.start)
      .lte("fecha_pago", range.end)
      .order("fecha_pago", { ascending: true })
      .range(offset, offset + pageSize - 1);

    let { data, error } = await run("*, pedidos ( referencia )");
    if (error) {
      const fallback = await run("*");
      if (fallback.error) throw fallback.error;
      data = fallback.data;
    }

    const rows = Array.isArray(data) ? data : [];
    items.push(...rows);
    if (rows.length < pageSize) break;
    offset += rows.length;
    if (offset > 50000) break;
  }

  return items;
}

async function refreshBackupSummary() {
  const range = readBackupRange();
  if (!range.ok) {
    state.backup.summary = null;
    setBackupSummary("Selecciona un rango para ver el resumen.");
    setBackupError(range.message);
    return null;
  }

  const requestId = ++backupRequestSeq;
  state.backup.loading = true;
  setBackupError("");
  setBackupSummary("Consultando comprobantes...");

  try {
    const items = await queryBackupComprobantes(range);
    if (requestId !== backupRequestSeq) return null;
    const imagenes = items.reduce((total, comprobante) => total + comprobanteImagenesCount(comprobante), 0);
    const summary = { desde: range.desde, hasta: range.hasta, items, comprobantes: items.length, imagenes };
    state.backup.summary = summary;
    setBackupSummary(items.length + " comprobantes, " + imagenes + " imágenes");
    return summary;
  } catch (error) {
    if (requestId !== backupRequestSeq) return null;
    state.backup.summary = null;
    setBackupSummary("No se pudo consultar el rango.");
    setBackupError(translateError(error, "No se pudieron consultar los comprobantes"));
    return null;
  } finally {
    if (requestId === backupRequestSeq) state.backup.loading = false;
  }
}

async function downloadBackupComprobantes() {
  if (state.backup.downloading) return;

  const range = readBackupRange();
  if (!range.ok) {
    setBackupError(range.message);
    return;
  }
  if (!window.JSZip) {
    setBackupError("No se pudo cargar JSZip. Revisa la conexión e inténtalo de nuevo.");
    return;
  }

  const btn = document.getElementById("backupDownloadBtn");
  const desdeEl = document.getElementById("backupDesde");
  const hastaEl = document.getElementById("backupHasta");
  state.backup.downloading = true;
  if (btn) btn.disabled = true;
  if (desdeEl) desdeEl.disabled = true;
  if (hastaEl) hastaEl.disabled = true;
  setBackupError("");
  setBackupProgress("Consultando comprobantes...");

  try {
    const summary = await refreshBackupSummary();
    if (!summary) return;
    if (summary.imagenes > 300) {
      const message = "Son muchas imágenes; elige un rango más corto";
      setBackupError(message);
      setBackupProgress("");
      showToast(message, "error", "Rango demasiado amplio");
      return;
    }
    if (!summary.comprobantes) {
      setBackupProgress("No hay comprobantes en este rango.");
      return;
    }

    const entries = [];
    summary.items.forEach((comprobante) => {
      const idPedido = comprobante.id_pedido;
      const referencia = backupReferencia(comprobante);
      const folder = backupMonthBogota(comprobanteFechaValor(comprobante)) +
        "/pedido-" + safeZipSegment(idPedido, "sin-id") + "_" + safeZipSegment(referencia, "sin-referencia");
      comprobanteImagenesValor(comprobante).forEach((path, index) => {
        entries.push({ path, folder, fileName: (index + 1) + ".webp" });
      });
    });

    const zip = new window.JSZip();
    const failed = [];
    let done = 0;
    const total = entries.length;

    for (let i = 0; i < entries.length; i += 4) {
      const batch = entries.slice(i, i + 4);
      await Promise.all(batch.map(async (entry) => {
        try {
          const { data, error } = await getSupabase()
            .storage
            .from(COMPROBANTE_BUCKET)
            .download(entry.path);
          if (error) throw error;
          if (!data) throw new Error("Archivo vacío");
          zip.file(entry.folder + "/" + entry.fileName, data);
        } catch (error) {
          failed.push(entry.path + " (" + supabaseErrorMessage(error, "No se pudo descargar") + ")");
        } finally {
          done += 1;
          setBackupProgress("Descargando " + done + " de " + total + "...");
        }
      }));
    }

    zip.file("resumen.csv", buildBackupCsv(summary.items));
    if (failed.length) {
      zip.file(
        "errores.txt",
        "\uFEFF" + "No se pudieron incluir estas imágenes:\r\n\r\n" + failed.join("\r\n") + "\r\n"
      );
    }

    setBackupProgress("Empaquetando ZIP...");
    const blob = await zip.generateAsync(
      { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
      (meta) => setBackupProgress("Empaquetando ZIP... " + Math.round(meta.percent) + "%")
    );

    const fileName = "Comprobantes_" + range.desde + "_al_" + range.hasta + ".zip";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (error) {}
    }, 15000);

    if (failed.length) {
      setBackupProgress("Respaldo incompleto: " + failed.length + " archivo(s) no incluidos.");
      showToast(
        "El respaldo se descargó, pero " + failed.length + " imagen(es) fallaron. Revisa errores.txt.",
        "error",
        "Respaldo incompleto"
      );
    } else {
      setBackupProgress("Respaldo listo.");
      showToast("Respaldo descargado correctamente.", "success", "Respaldo listo");
    }
  } catch (error) {
    const message = translateError(error, "No se pudo generar el respaldo");
    setBackupError(message);
    setBackupProgress("");
    showToast(message, "error", "Error en el respaldo");
  } finally {
    state.backup.downloading = false;
    if (btn) btn.disabled = false;
    if (desdeEl) desdeEl.disabled = false;
    if (hastaEl) hastaEl.disabled = false;
  }
}


/* =========================================================
   PEDIDO A PROVEEDOR
   ========================================================= */

let provCache = { lotes: [] };

function showProvBox(id, v) {
  const el = document.getElementById(id);
  if (el) el.style.display = v ? "" : "none";
}

function getProvDatos() {
  try { return JSON.parse(localStorage.getItem("auraeProvDatos") || "{}"); } catch { return {}; }
}
function openProvDatosModal() {
  const d = getProvDatos();
  document.getElementById("pdNombre").value = d.nombre || "";
  document.getElementById("pdCedula").value = d.cedula || "";
  document.getElementById("pdDir").value = d.dir || "";
  document.getElementById("pdCiudad").value = d.ciudad || "";
  document.getElementById("pdComp").value = d.comp || "";
  document.getElementById("pdCel").value = d.cel || "";
  document.getElementById("provDatosModal").classList.add("active");
}
function closeProvDatosModal() { document.getElementById("provDatosModal").classList.remove("active"); }
function saveProvDatos(e) {
  e.preventDefault();
  const d = {
    nombre: document.getElementById("pdNombre").value,
    cedula: document.getElementById("pdCedula").value,
    dir: document.getElementById("pdDir").value,
    ciudad: document.getElementById("pdCiudad").value,
    comp: document.getElementById("pdComp").value,
    cel: document.getElementById("pdCel").value
  };
  try { localStorage.setItem("auraeProvDatos", JSON.stringify(d)); } catch {}
  closeProvDatosModal();
}

function fmtFechaCO(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
}

function limpiarTono(t) {
  if (!t) return "Sin tono";
  let s = String(t).trim();
  s = s.replace(/^\d+\.\s*/, "");
  return s || "Sin tono";
}

async function loadProveedor() {
  showProvBox("provLoadingBox", true);
  showProvBox("provErrorBox", false);
  showProvBox("provEmptyBox", false);
  showProvBox("provTableWrap", false);
  document.getElementById("provLotes").textContent = "";

  const estado = document.getElementById("provEstado")?.value || "pagado";
  const desde = document.getElementById("provDesde")?.value;
  const hasta = document.getElementById("provHasta")?.value;

  try {
    const sb = getSupabase();
    const [{ data: cortes }, { data: det }] = await Promise.all([
      sb.from("cortes_proveedor").select("*").order("fecha_corte", { ascending: false }),
      sb.from("detalle_pedido").select(`
        cantidad, tono,
        pedidos!inner ( id_pedido, referencia, estado, fecha ),
        productos ( id_producto, referencia, nombre, imagen_url, precio, pedidos_clientes, tonos, proveedores ( nombre ) )
      `)
    ]);

    if (!det) throw new Error("Sin datos");

    let rows = Array.isArray(det) ? det : [];
    rows = rows.filter(d => {
      const p = Array.isArray(d.pedidos) ? d.pedidos[0] : d.pedidos;
      if (!p || p.estado === "cancelado") return false;
      if (estado === "pagado" && p.estado !== "pagado") return false;
      if (estado === "pendiente_pago" && p.estado !== "pendiente_pago") return false;
      if (estado === "todos" && !["pagado","pendiente_pago","en_despacho","entregado"].includes(p.estado)) return false;
      return true;
    });

    const cortesList = (Array.isArray(cortes) ? cortes : []).filter(c => !c.anulado).sort((a,b)=> new Date(a.fecha_corte)-new Date(b.fecha_corte));
    const lastCut = cortesList.length ? cortesList[cortesList.length-1] : null;

    const lotes = [];
    const current = rows.filter(d => {
      const p = Array.isArray(d.pedidos) ? d.pedidos[0] : d.pedidos;
      if (lastCut) return new Date(p.fecha) > new Date(lastCut.fecha_corte);
      return true;
    });
    lotes.push({ type: "actual", fechaCorte: null, items: current });

    for (let i=cortesList.length-1; i>=0; i--) {
      const c = cortesList[i];
      const prev = cortesList[i-1];
      const items = rows.filter(d => {
        const p = Array.isArray(d.pedidos) ? d.pedidos[0] : d.pedidos;
        const f = new Date(p.fecha);
        const cut = new Date(c.fecha_corte);
        const pcut = prev ? new Date(prev.fecha_corte) : new Date(0);
        return f <= cut && f > pcut;
      });
      lotes.push({ type: "corte", corte: c, items });
    }

    renderLotes(lotes, desde, hasta);
  } catch (e) {
    showProvBox("provLoadingBox", false);
    showProvBox("provErrorBox", true);
    document.getElementById("provErrorMessage").textContent = translateError(e, "Error");
  }
}

function groupItems(items) {
  const map = new Map();
  let sinValor = false;
  for (const d of items) {
    const prod = Array.isArray(d.productos) ? d.productos[0] : d.productos;
    const prov = prod && prod.proveedores && (Array.isArray(prod.proveedores) ? prod.proveedores[0] : prod.proveedores);
    const tono = limpiarTono(d.tono);
    const key = (prod?.referencia || "") + "|" + tono + "|" + (prov?.nombre || "");
    if (prod && (prod.pedidos_clientes === null || prod.pedidos_clientes === undefined)) sinValor = true;
    const pc = prod?.pedidos_clientes !== null && prod?.pedidos_clientes !== undefined ? Number(prod.pedidos_clientes) : NaN;
    if (!map.has(key)) {
      map.set(key, { imagen_url: prod?.imagen_url || "", referencia: prod?.referencia || "", nombre: prod?.nombre || "", tono, cantidad_total: 0, pedidos_clientes: pc, proveedor: prov?.nombre || "" });
    }
    map.get(key).cantidad_total += Number(d.cantidad || 0);
  }
  const list = Array.from(map.values()).sort((a,b)=>(a.proveedor||"").localeCompare(b.proveedor||"")||(a.referencia||"").localeCompare(b.referencia||""));
  return { list, sinValor };
}

function renderLotes(lotes, desde, hasta) {
  showProvBox("provLoadingBox", false);
  const cont = document.getElementById("provLotes");
  cont.textContent = "";

  if (!lotes.some((l) => l.items && l.items.length)) {
    showProvBox("provEmptyBox", true);
    return;
  }
  showProvBox("provEmptyBox", false);

  const headerCell = (label, align) => {
    const th = createEl("th", null, label);
    if (align) th.style.textAlign = align;
    return th;
  };

  lotes.forEach((lote) => {
    const { list, sinValor } = groupItems(lote.items);
    if (!list.length) return;

    const header = applyStyles(createEl("div"), {
      background: "#F9A8D4",
      padding: "10px 14px",
      borderRadius: "8px",
      margin: "10px 0",
      fontWeight: "700",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      flexWrap: "wrap",
      gap: "8px"
    });
    header.appendChild(
      createEl(
        "div",
        null,
        lote.type === "actual" ? "Pedido actual" : "Pedido enviado: " + fmtFechaCO(lote.corte.fecha_corte)
      )
    );

    const controls = applyStyles(createEl("div"), {
      display: "flex",
      gap: "8px",
      alignItems: "center",
      flexWrap: "wrap"
    });

    if (lote.type === "actual") {
      const fecha = document.createElement("input");
      fecha.type = "date";
      fecha.id = "corteFecha";
      fecha.value = new Date().toISOString().slice(0, 10);

      const nota = document.createElement("input");
      nota.type = "text";
      nota.id = "corteNota";
      nota.placeholder = "Nota opcional";

      const marcar = createEl("button", "btn btn-primary btn-sm", "Marcar como enviado");
      marcar.type = "button";
      marcar.setAttribute("data-marcar", "actual");

      const excel = createEl("button", "btn btn-secondary btn-sm", "Descargar Excel");
      excel.type = "button";
      excel.setAttribute("data-excel", "actual");

      controls.appendChild(fecha);
      controls.appendChild(nota);
      controls.appendChild(marcar);
      controls.appendChild(excel);
    } else {
      const c = lote.corte;
      const deshacer = createEl("button", "btn btn-secondary btn-sm", "Deshacer");
      deshacer.type = "button";
      deshacer.setAttribute("data-deshacer", String(c.id_corte));

      const excel = createEl("button", "btn btn-secondary btn-sm", "Descargar Excel");
      excel.type = "button";
      excel.setAttribute("data-excel", "corte:" + c.id_corte);

      controls.appendChild(deshacer);
      controls.appendChild(excel);
    }

    header.appendChild(controls);
    cont.appendChild(header);

    if (sinValor) {
      cont.appendChild(
        applyStyles(createEl("div", null, "Hay productos sin Precio proveedor"), {
          background: "#FEF3C7",
          padding: "8px 12px",
          borderRadius: "8px",
          marginBottom: "8px",
          color: "#92400E"
        })
      );
    }

    const wrapper = createEl("div", "admin-table-wrapper");
    const table = createEl("table", "admin-table");
    const thead = createEl("thead");
    const headRow = createEl("tr");
    [
      ["Proveedor", ""],
      ["Imagen", ""],
      ["Referencia", ""],
      ["Nombre", ""],
      ["Tono / DescripciÃ³n", ""],
      ["Cantidad total", "center"],
      ["Precio proveedor", "right"],
      ["Subtotal", "right"]
    ].forEach(([label, align]) => headRow.appendChild(headerCell(label, align)));
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = createEl("tbody");
    let lastProv = "";
    let total = 0;

    list.forEach((r) => {
      if (r.proveedor !== lastProv) {
        lastProv = r.proveedor;
        const provRow = createEl("tr");
        const provCell = createEl("td", null, lastProv || "Sin proveedor");
        provCell.setAttribute("colspan", "8");
        applyStyles(provCell, { background: "#F9FAFB", fontWeight: "700" });
        provRow.appendChild(provCell);
        tbody.appendChild(provRow);
      }

      const pc = r.pedidos_clientes;
      const sub = isNaN(pc) ? 0 : pc * Number(r.cantidad_total || 0);
      total += sub;

      const tr = createEl("tr");
      tr.appendChild(createEl("td"));

      const tdImg = createEl("td");
      if (r.imagen_url) {
        const img = createEl("img", "cell-img");
        img.src = r.imagen_url;
        img.alt = "";
        tdImg.appendChild(img);
      }
      tr.appendChild(tdImg);

      tr.appendChild(createEl("td", "cell-ref", r.referencia));
      tr.appendChild(createEl("td", "cell-name", r.nombre));
      tr.appendChild(createEl("td", null, r.tono));
      tr.appendChild(applyStyles(createEl("td", null, r.cantidad_total), { textAlign: "center" }));
      tr.appendChild(applyStyles(createEl("td", null, isNaN(pc) ? "â€”" : formatPrecio(pc)), { textAlign: "right" }));
      tr.appendChild(applyStyles(createEl("td", null, isNaN(pc) ? "â€”" : formatPrecio(sub)), { textAlign: "right" }));
      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrapper.appendChild(table);
    wrapper.appendChild(
      applyStyles(createEl("div", null, "Total: " + formatPrecio(total)), {
        textAlign: "right",
        marginTop: "10px",
        fontWeight: "700"
      })
    );
    cont.appendChild(wrapper);
  });

  showProvBox("provTableWrap", true);
}

async function deshacerCorte(id) {
  if (!confirm("Â¿Deshacer este corte?")) return;
  try {
    const sb = getSupabase();
    await sb.from("cortes_proveedor").update({ anulado: true }).eq("id_corte", id);
    loadProveedor();
  } catch (e) {
    alert(translateError(e, "Error"));
  }
}

function renderProveedor(list, sinValor) {
  showProvBox("provLoadingBox", false);
  const body = document.getElementById("provTableBody");
  if (!body) return;

  body.textContent = "";
  if (!list.length) {
    showProvBox("provEmptyBox", true);
    return;
  }

  let lastProv = "";
  let total = 0;

  list.forEach((r) => {
    if (r.proveedor !== lastProv) {
      lastProv = r.proveedor;
      const provRow = createEl("tr");
      const provCell = createEl("td", null, lastProv || "Sin proveedor");
      provCell.setAttribute("colspan", "8");
      applyStyles(provCell, { background: "#F9FAFB", fontWeight: "700" });
      provRow.appendChild(provCell);
      body.appendChild(provRow);
    }

    const pc = r.pedidos_clientes;
    const sub = isNaN(pc) ? 0 : pc * Number(r.cantidad_total || 0);
    total += sub;

    const tr = createEl("tr");
    tr.appendChild(createEl("td"));

    const tdImg = createEl("td");
    if (r.imagen_url) {
      const img = createEl("img", "cell-img");
      img.src = r.imagen_url;
      img.alt = "";
      tdImg.appendChild(img);
    }
    tr.appendChild(tdImg);

    tr.appendChild(createEl("td", "cell-ref", r.referencia));
    tr.appendChild(createEl("td", "cell-name", r.nombre));
    tr.appendChild(createEl("td", null, r.tono || "-"));
    tr.appendChild(applyStyles(createEl("td", null, r.cantidad_total), { textAlign: "center" }));
    tr.appendChild(applyStyles(createEl("td", null, isNaN(pc) ? "â€”" : formatPrecio(pc)), { textAlign: "right" }));
    tr.appendChild(applyStyles(createEl("td", null, isNaN(pc) ? "â€”" : formatPrecio(sub)), { textAlign: "right" }));
    body.appendChild(tr);
  });

  const totalEl = document.getElementById("provTotalGeneral");
  if (totalEl) totalEl.textContent = formatPrecio(total);
  if (sinValor) {
    const nota = document.getElementById("provNotaSinValor");
    if (nota) {
      nota.textContent = "Hay productos sin valor en Pedidos clientes";
      nota.style.display = "block";
    }
  }
  showProvBox("provTableWrap", true);
}

async function descargarExcelProv(key) {
  const btn = document.querySelector("button[data-excel='"+key+"']");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = "Generando Excel...";
  try {
    if (typeof ExcelJS === "undefined") throw new Error("ExcelJS no cargado");
    const wb = new ExcelJS.Workbook();
    const datos = getProvDatos();
    const sb = getSupabase();
    const [{ data: cortes }, { data: det }] = await Promise.all([
      sb.from("cortes_proveedor").select("*").order("fecha_corte", { ascending: true }),
      sb.from("detalle_pedido").select(`cantidad, tono, pedidos!inner ( id_pedido, referencia, estado, fecha ), productos ( referencia, nombre, imagen_url, precio, pedidos_clientes, tonos, proveedores ( nombre ) )`)
    ]);
    let items = [];
    let fileName = "Pedido_Proveedor_" + new Date().toISOString().slice(0,10) + ".xlsx";
    if (key === "actual") {
      const cortesList = (Array.isArray(cortes) ? cortes : []).filter(c => !c.anulado).sort((a,b)=> new Date(a.fecha_corte)-new Date(b.fecha_corte));
      const lastCut = cortesList.length ? cortesList[cortesList.length-1] : null;
      items = (Array.isArray(det)?det:[]).filter(d=>{
        const p = Array.isArray(d.pedidos)?d.pedidos[0]:d.pedidos;
        if (!p || p.estado==="cancelado") return false;
        if (lastCut) return new Date(p.fecha) > new Date(lastCut.fecha_corte);
        return true;
      });
    } else if (key.startsWith("corte:")) {
      const idc = key.split(":")[1];
      const cortesList = (Array.isArray(cortes) ? cortes : []).filter(c => !c.anulado).sort((a,b)=> new Date(a.fecha_corte)-new Date(b.fecha_corte));
      const c = cortesList.find(x=>String(x.id_corte)===String(idc));
      if (!c) throw new Error("Corte no encontrado");
      const idx = cortesList.findIndex(x=>String(x.id_corte)===String(idc));
      const prev = cortesList[idx-1];
      items = (Array.isArray(det)?det:[]).filter(d=>{
        const p = Array.isArray(d.pedidos)?d.pedidos[0]:d.pedidos;
        if (!p || p.estado==="cancelado") return false;
        const f=new Date(p.fecha); const cut=new Date(c.fecha_corte); const pcut=prev?new Date(prev.fecha_corte):new Date(0);
        return f<=cut && f>pcut;
      });
      fileName = "Pedido_Proveedor_" + (prev?new Date(prev.fecha_corte).toISOString().slice(0,10):new Date(0).toISOString().slice(0,10)) + "_al_" + new Date(c.fecha_corte).toISOString().slice(0,10) + ".xlsx";
    }
    const { list } = groupItems(items);
    const provs = {};
    for (const r of list) { const pn=r.proveedor||"Sin proveedor"; if(!provs[pn]) provs[pn]=[]; provs[pn].push(r); }
    async function fetchImageAsBase64(url){
      try {
        if (!url) return null;
        const res = await fetch(url, { mode:"cors" });
        const blob = await res.blob();
        return new Promise((resolve)=>{
          const img = new Image();
          img.crossOrigin = "anonymous";
          const reader = new FileReader();
          reader.addEventListener("load", function(){
            const canvas = document.createElement("canvas");
            canvas.width=80; canvas.height=80;
            const ctx = canvas.getContext("2d");
            img.addEventListener("load", function(){ ctx.drawImage(img,0,0,80,80); resolve(canvas.toDataURL("image/png")); });
            img.src = reader.result;
          });
          reader.readAsDataURL(blob);
        });
      } catch(e){ return null; }
    }
    const imgCache = {};
    async function loadImg(url){ if(!url) return null; if(imgCache[url]) return imgCache[url]; imgCache[url]=await fetchImageAsBase64(url); return imgCache[url]; }
    // limit concurrency
    const tasks = [];
    for (const pn of Object.keys(provs)){
      for (const r of provs[pn]) tasks.push({pn, r, p: loadImg(r.imagen_url)});
    }
    const results = [];
    let i=0;
    while(i<tasks.length){ const batch = tasks.slice(i,i+5); await Promise.all(batch.map(async t=>{ const d=await t.p; results.push({pn:t.pn,r:t.r,data:d}); })); i+=5; }
    const mapRes = {};
    for (const x of results){ if(!mapRes[x.pn]) mapRes[x.pn]=[]; mapRes[x.pn].push(x); }
    for (const pn of Object.keys(provs)) {
      const ws = wb.addWorksheet(pn.substring(0,31).replace(/[:\\/?*\[\]]/g,'_')||"Sin proveedor");
      ws.getCell('A1').value = "Nombre y apellido:"; ws.getCell('B1').value = datos.nombre||""; ws.getCell('A1').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; ws.mergeCells('B1:F1');
      ws.getCell('A2').value = "CÃ©dula o Nit:"; ws.getCell('B2').value = datos.cedula||""; ws.getCell('A2').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; ws.mergeCells('B2:F2');
      ws.getCell('A3').value = "DirecciÃ³n: Barrio:"; ws.getCell('B3').value = datos.dir||""; ws.getCell('A3').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; ws.mergeCells('B3:F3');
      ws.getCell('A4').value = "Ciudad: Complemento de direcciÃ³n:"; ws.getCell('B4').value = ((datos.ciudad||"")+" "+(datos.comp||"")).trim(); ws.getCell('A4').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; ws.mergeCells('B4:F4');
      ws.getCell('A5').value = "Celular:"; ws.getCell('B5').value = datos.cel||""; ws.getCell('A5').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; ws.mergeCells('B5:F5');
      ws.addRow([]);
      ws.addRow(["Pedido del " + new Date().toLocaleDateString('es-CO',{timeZone:'America/Bogota'})]);
      ws.addRow([]);
      const hrow = ws.addRow(["IMAGEN","REFERENCIA","CANTIDAD","TONO / DESCRIPCIÃ“N","PRECIO PROVEEDOR","TOTAL"]);
      hrow.height = 18;
      for(let i=1;i<=6;i++){ const c=hrow.getCell(i); c.font={bold:true,name:'Calibri',size:11}; c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; c.border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};}
      ws.columns = [{width:14},{width:14},{width:12},{width:45},{width:18},{width:16}];
      const itemsPn = mapRes[pn]||[];
      for (const it of itemsPn) {
        const r = it.r;
        const row = ws.addRow(["", r.referencia, Number(r.cantidad_total||0), r.tono, isNaN(r.pedidos_clientes)?null:Number(r.pedidos_clientes), {formula:`C${ws.rowCount+1}*E${ws.rowCount+1}`}]);
        row.height = 60;
        row.getCell(1).font={name:'Calibri',size:11};
        row.getCell(2).font={name:'Calibri',size:11};
        row.getCell(3).font={name:'Calibri',size:11};
        row.getCell(4).font={name:'Calibri',size:11};
        row.getCell(5).numFmt = '"$" #,##0';
        row.getCell(5).font={name:'Calibri',size:11};
        row.getCell(6).numFmt = '"$" #,##0';
        row.getCell(6).font={name:'Calibri',size:11};
        for(let i=1;i<=6;i++){ row.getCell(i).border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};}
        if (it.data) {
          const imgId = wb.addImage({ base64: it.data.split(',')[1], extension: 'png' });
          ws.addImage(imgId, { tl: { col: 0, row: row.number-1 }, ext: { width: 60, height: 60 } });
        } else {
          row.getCell(1).value = "sin imagen";
        }
      }
      const tr = ws.addRow(["","","","TOTAL","",""]);
      tr.getCell(4).font={bold:true,name:'Calibri',size:11};
      tr.getCell(6).font={bold:true,name:'Calibri',size:11};
      tr.getCell(6).numFmt = '"$" #,##0';
      tr.getCell(6).value = {formula:`SUM(F${hrow.number+1}:F${tr.number-1})`};
      for(let i=1;i<=6;i++){ tr.getCell(i).border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};}
      for(let i=1;i<=5;i++){ ws.getRow(i).font={name:'Calibri',size:11}; ws.getRow(i).getCell(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFCEAFB'}}; }
    }
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download=fileName; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    btn.disabled=false; btn.textContent="Listo";
    setTimeout(()=>{ btn.textContent=oldText; }, 1500);
  } catch(e) { btn.disabled=false; btn.textContent=oldText; alert(e.message||e); }
}

/* =========================================================
   PEDIDOS - liberar reserva
   ========================================================= */

async function liberarReservaPedido(idPedido) {
  if (!confirm("Â¿Cancelar este pedido pendiente de pago? Se liberarÃ¡ la reserva de inventario.")) return;
  try {
    const sb = getSupabase();
    const { error } = await sb.rpc("liberar_reserva_pedido", { p_id_pedido: Number(idPedido) });
    if (error) throw error;
    showToast("Reserva liberada. Pedido cancelado.", "success");
    closeOrderModal();
    await loadOrders();
  } catch (error) {
    showToast(translateError(error, "No se pudo liberar la reserva"), "error", "Error");
  }
}

/* =========================================================
   PEDIDOS - actualizar estado de envÃ­o
   ========================================================= */

function lockEnvioSelect(idPedido, disabled) {
  document
    .querySelectorAll('select.envio-select[data-id="' + idPedido + '"]')
    .forEach((s) => (s.disabled = disabled));
}

async function updateEnvioEstado(idPedido, selectEl) {
  const pedido = state.orders.find((p) => String(p.id_pedido) === String(idPedido));
  if (!pedido || isRecoge(pedido)) return;

  const nuevoEstado = selectEl.value;
  const envio = getEnvio(pedido);
  const anterior = envio && envio.estado ? envio.estado : "preparando";

  if (nuevoEstado === anterior) return;

  selectEl.disabled = true;

  // ActualizaciÃ³n optimista: se pinta al instante y se revierte si falla.
  if (envio) envio.estado = nuevoEstado;
  else pedido.envios = { direccion: null, estado: nuevoEstado, fecha_envio: null };
  renderOrders();
  lockEnvioSelect(idPedido, true);

  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from("envios")
      .update({ estado: nuevoEstado })
      .eq("id_pedido", idPedido)
      .select("id_envio, id_pedido, direccion, estado, fecha_envio")
      .single();

    if (error) {
      // Si el pedido no tiene fila en envios, se crea con un upsert.
      if (error.code === "PGRST116") {
        const { data: nuevo, error: errorUpsert } = await sb
          .from("envios")
          .upsert(
            { id_pedido: Number(idPedido), estado: nuevoEstado },
            { onConflict: "id_pedido" }
          )
          .select("id_envio, id_pedido, direccion, estado, fecha_envio")
          .single();
        if (errorUpsert) throw errorUpsert;
        pedido.envios = nuevo ? [nuevo] : pedido.envios;
        renderOrders();
        showToast("EnvÃ­o actualizado a " + estadoEnvioLabel(nuevoEstado) + ".", "success");
        return;
      }
      throw error;
    }

    if (data) pedido.envios = [data];
    renderOrders();
    showToast("EnvÃ­o actualizado a " + estadoEnvioLabel(nuevoEstado) + ".", "success");
  } catch (error) {
    // ReversiÃ³n al estado anterior.
    if (envio) envio.estado = anterior;
    else pedido.envios = null;
    renderOrders();
    showToast(translateError(error, "No se pudo actualizar el envÃ­o"), "error", "Error");
  }
}

/* ---------- eventos ---------- */

function debounce(fn, delay) {
  let timer = null;
  return function () {
    const args = arguments;
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(null, args), delay);
  };
}

function bindEvents() {
  initBackupDates();
  const backupDesde = document.getElementById("backupDesde");
  const backupHasta = document.getElementById("backupHasta");
  const backupBtn = document.getElementById("backupDownloadBtn");
  if (backupDesde) backupDesde.addEventListener("change", debounce(refreshBackupSummary, 300));
  if (backupHasta) backupHasta.addEventListener("change", debounce(refreshBackupSummary, 300));
  if (backupBtn) backupBtn.addEventListener("click", downloadBackupComprobantes);

  document.getElementById("loginForm").addEventListener("submit", handleLogin);
  document.getElementById("logoutBtn").addEventListener("click", handleLogout);
  document.getElementById("reloadBtn").addEventListener("click", loadProducts);
  document.getElementById("retryBtn").addEventListener("click", loadProducts);
  document.getElementById("newProductBtn").addEventListener("click", () => openProductModal(null));
  document.getElementById("productForm").addEventListener("submit", handleSubmit);

  document.getElementById("adminSearch").addEventListener(
    "input",
    debounce(function (e) {
      state.search = e.target.value;
      state.productPage = 1;
      document.getElementById("adminSearchClear").classList.toggle("visible", !!state.search);
      loadProducts();
    }, 300)
  );

  document.getElementById("adminSearchClear").addEventListener("click", () => {
    const input = document.getElementById("adminSearch");
    input.value = "";
    state.search = "";
    state.productPage = 1;
    document.getElementById("adminSearchClear").classList.remove("visible");
    loadProducts();
    input.focus();
  });

  document.getElementById("filterEstado").addEventListener("change", (e) => {
    state.filter = e.target.value;
    state.productPage = 1;
    loadProducts();
  });

  const prevProductPage = document.getElementById("prevProductPageBtn");
  const nextProductPage = document.getElementById("nextProductPageBtn");
  if (prevProductPage) prevProductPage.addEventListener("click", () => changeProductPage(-1));
  if (nextProductPage) nextProductPage.addEventListener("click", () => changeProductPage(1));

  ["adminTableBody", "adminMobileCards"].forEach((id) => {
    const container = document.getElementById(id);
    if (!container) return;
    container.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const action = button.getAttribute("data-action");
      const productId = button.getAttribute("data-id");
      if (action === "edit") {
        const producto = state.products.find((p) => String(p.id_producto) === String(productId));
        if (producto) openProductModal(producto);
      } else if (action === "toggle") {
        toggleActivo(productId);
      }
    });
  });

  /* --- pestaÃ±as --- */
  document.querySelectorAll(".admin-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchView(tab.getAttribute("data-view")));
  });

  document.getElementById("provDatos")?.addEventListener("click", openProvDatosModal);
  document.getElementById("provDatosClose")?.addEventListener("click", closeProvDatosModal);
  document.getElementById("provDatosCancel")?.addEventListener("click", closeProvDatosModal);
  document.getElementById("provDatosModal")?.addEventListener("click", (e) => { if (e.target.id === "provDatosModal") closeProvDatosModal(); });
  document.getElementById("provDatosForm")?.addEventListener("submit", saveProvDatos);
  document.getElementById("provEstado")?.addEventListener("change", () => { clearTimeout(window._provT); window._provT = setTimeout(loadProveedor, 300); });
  document.getElementById("provDesde")?.addEventListener("change", () => { clearTimeout(window._provT); window._provT = setTimeout(loadProveedor, 300); });
  document.getElementById("provHasta")?.addEventListener("change", () => { clearTimeout(window._provT); window._provT = setTimeout(loadProveedor, 300); });
  document.getElementById("provLotes")?.addEventListener("click", (e) => {
    const m = e.target.closest("button[data-marcar]");
    if (m) { marcarEnviado(m.dataset.marcar); return; }
    const d = e.target.closest("button[data-deshacer]");
    if (d) { deshacerCorte(d.dataset.deshacer); return; }
    const x = e.target.closest("button[data-excel]");
    if (x) { descargarExcelProv(x.dataset.excel); }
  });

  /* --- bÃºsqueda de pedidos --- */
  document.getElementById("orderSearch").addEventListener(
    "input",
    debounce(function (e) {
      state.orderSearch = e.target.value;
      document.getElementById("orderSearchClear").classList.toggle("visible", !!state.orderSearch);
      renderOrders();
    }, 250)
  );

  document.getElementById("orderSearchClear").addEventListener("click", () => {
    const input = document.getElementById("orderSearch");
    input.value = "";
    state.orderSearch = "";
    document.getElementById("orderSearchClear").classList.remove("visible");
    renderOrders();
    input.focus();
  });

  /* --- filtros de estado (chips) --- */
  document.getElementById("orderChips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-order-filter]");
    if (!chip) return;
    state.orderFilter = chip.getAttribute("data-order-filter");
    renderOrders();
  });

  /* --- reintentar realtime --- */
  document.getElementById("reconnectBtn").addEventListener("click", () => {
    setRealtimeStatus("connecting", "Reconectando...");
    subscribeRealtime();
  });

  /* --- reintentar carga de pedidos --- */
  document.getElementById("ordRetryBtn").addEventListener("click", loadOrders);

  /* --- reintentar carga de reseÃ±as --- */
  document.getElementById("revRetryBtn").addEventListener("click", loadResenas);

  /* --- filtros de reseÃ±as (chips) --- */
  document.getElementById("reviewChips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-review-filter]");
    if (!chip) return;
    state.reviewFilter = chip.getAttribute("data-review-filter");
    renderResenas();
  });

  /* --- modal editar reseÃ±a --- */
  document.getElementById("reviewModal").addEventListener("click", (e) => {
    if (e.target.id === "reviewModal") closeReviewModal();
  });
  document.getElementById("revModalClose").addEventListener("click", closeReviewModal);
  document.getElementById("revModalCancel").addEventListener("click", closeReviewModal);
  document.getElementById("reviewFormAdmin").addEventListener("submit", handleReviewEditSubmit);

  const productModal = document.getElementById("productModal");
  productModal?.addEventListener("click", (e) => {
    if (e.target === productModal) closeProductModal();
  });
  document.getElementById("productModalClose")?.addEventListener("click", closeProductModal);
  document.getElementById("productModalCancel")?.addEventListener("click", closeProductModal);

  const videoModal = document.getElementById("videoModal");
  videoModal?.addEventListener("click", (e) => {
    if (e.target === videoModal) closeVideoModal();
  });
  document.getElementById("videoModalClose")?.addEventListener("click", closeVideoModal);
  document.getElementById("videoModalCancel")?.addEventListener("click", closeVideoModal);

  /* --- modal detalle --- */
  document.getElementById("orderModal").addEventListener("click", (e) => {
    if (e.target.id === "orderModal") closeOrderModal();
  });
  document.getElementById("orderModalClose").addEventListener("click", closeOrderModal);
  document.getElementById("ordModalCancel").addEventListener("click", closeOrderModal);
  const orderModalEl = document.getElementById("orderModal");
  orderModalEl.addEventListener("change", handleOrderModalChange);
  orderModalEl.addEventListener("input", handleOrderModalInput);
  orderModalEl.addEventListener("submit", handleOrderModalSubmit);
  orderModalEl.addEventListener("dragover", handleComprobanteDragOver);
  orderModalEl.addEventListener("dragleave", handleComprobanteDragLeave);
  orderModalEl.addEventListener("drop", handleComprobanteDrop);
  document.addEventListener("paste", handleComprobantePaste);

  /* --- visor de comprobante --- */
  const comprobanteLightbox = document.getElementById("comprobanteLightbox");
  if (comprobanteLightbox) {
    comprobanteLightbox.addEventListener("click", (e) => {
      if (e.target === comprobanteLightbox) closeComprobanteLightbox();
    });
  }
  document.getElementById("comprobanteLightboxClose").addEventListener("click", closeComprobanteLightbox);
  document.getElementById("comprobanteLightboxPrev")?.addEventListener("click", () => moveComprobanteLightbox(-1));
  document.getElementById("comprobanteLightboxNext")?.addEventListener("click", () => moveComprobanteLightbox(1));

  /* --- cambio de estado de envÃ­o (evento change, no click) --- */
  document.addEventListener("change", (e) => {
    const select = e.target.closest("select.envio-select");
    if (!select) return;
    updateEnvioEstado(select.getAttribute("data-id"), select);
  });

  document.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("button[data-order-tab]");
    if (tabBtn) {
      showOrderTab(tabBtn.getAttribute("data-order-tab"));
      return;
    }

    const compBtn = e.target.closest("[data-comp-action]");
    if (compBtn) {
      if (e.target.id !== "compImagenInput") handleComprobanteAction(compBtn);
      return;
    }

    const pagoBtn = e.target.closest("button[data-pago-action]");
    if (pagoBtn) {
      const action = pagoBtn.getAttribute("data-pago-action");
      const id = pagoBtn.getAttribute("data-id");
      if (action === "confirmar" && id) {
        showOrderTab("comprobante", { method: pagoBtn.getAttribute("data-metodo") || null });
      }
      if (action === "liberar" && id) liberarReservaPedido(id);
      return;
    }

    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    const id = btn.getAttribute("data-id");

    if (action === "detail") {
      openOrderDetail(id);
    } else if (action === "cobro") {
      openOrderDetail(id, { openComprobante: true });
    } else if (action === "resena-publicar") {
      setResenaEstado(id, true);
    } else if (action === "resena-ocultar") {
      setResenaEstado(id, false);
    } else if (action === "resena-editar") {
      openReviewModal(id);
    }
  });

  document.addEventListener("keydown", (e) => {
    const lightbox = document.getElementById("comprobanteLightbox");
    if (lightbox && lightbox.classList.contains("active")) {
      if (e.key === "Escape") {
        closeComprobanteLightbox();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveComprobanteLightbox(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moveComprobanteLightbox(1);
      }
      return;
    }
    if (e.key !== "Escape") return;
    if (document.getElementById("orderModal").classList.contains("active")) {
      closeOrderModal();
    } else if (document.getElementById("reviewModal").classList.contains("active")) {
      closeReviewModal();
    } else {
      closeProductModal();
    }
  });
}

document.addEventListener("DOMContentLoaded", init);

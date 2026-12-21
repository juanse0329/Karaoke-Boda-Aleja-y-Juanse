/* Lanzador del karaoke: interfaz. Habla con Python por window.pywebview.api */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  let api = null;
  let CFG = {};
  let ultimoIp = "";
  let sondeo = null;
  let ocupado = false;

  // ---------------------------------------------------------------- utilidades
  function mostrar(id) {
    $$(".vista").forEach((v) => v.classList.toggle("activa", v.id === id));
    if (id === "v-panel") empezarSondeo(); else pararSondeo();
  }

  function rellenarRuta(el, ruta, vacio) {
    el.textContent = ruta || vacio;
    el.title = ruta || "";
    el.classList.toggle("lleno", !!ruta);
  }

  function opcionesIp(select, ips, manual) {
    select.innerHTML = "";
    const auto = document.createElement("option");
    auto.value = "";
    auto.textContent = `Automática${ips[0] ? " (" + ips[0] + ")" : ""}`;
    select.appendChild(auto);
    const todas = ips.slice();
    if (manual && !todas.includes(manual)) todas.push(manual);
    todas.forEach((ip) => {
      const o = document.createElement("option");
      o.value = ip;
      o.textContent = ip;
      select.appendChild(o);
    });
    select.value = manual || "";
  }

  async function infoCarpeta(ruta, nota) {
    if (!ruta) { nota.textContent = ""; nota.className = "nota"; return null; }
    const r = await api.contar(ruta);
    if (!r.existe) { nota.textContent = "La carpeta no existe."; nota.className = "nota mal"; }
    else if (!r.canciones) { nota.textContent = "No hay videos en esta carpeta."; nota.className = "nota mal"; }
    else { nota.textContent = `${r.canciones} canciones encontradas`; nota.className = "nota ok"; }
    return r;
  }

  // ---------------------------------------------------------------- asistente
  const borrador = { evento: "", carpeta_videos: "", carpeta_miniaturas: "", ip_manual: "", puerto_https: 8443 };
  let paso = 1;

  function irPaso(n) {
    paso = n;
    $$(".paso").forEach((p) => p.classList.toggle("on", Number(p.dataset.paso) === n));
    $$("#pasos li").forEach((li, i) => {
      li.classList.toggle("on", i + 1 === n);
      li.classList.toggle("hecho", i + 1 < n);
    });
    $("#a-atras").style.visibility = n === 1 ? "hidden" : "visible";
    $("#a-sig").textContent = n === 3 ? "Guardar y empezar" : "Siguiente";
    if (n === 1) setTimeout(() => $("#a-evento").focus(), 50);
  }

  async function abrirAsistente() {
    borrador.evento = CFG.evento && CFG.evento !== "Karaoke" ? CFG.evento : "";
    borrador.carpeta_videos = CFG.carpeta_videos || "";
    borrador.carpeta_miniaturas = CFG.carpeta_miniaturas || "";
    borrador.puerto_https = CFG.puerto_https || 8443;
    $("#a-evento").value = borrador.evento;
    $("#a-puerto").value = borrador.puerto_https;
    rellenarRuta($("#a-videos-ruta"), borrador.carpeta_videos, "Sin elegir");
    rellenarRuta($("#a-thumbs-ruta"), borrador.carpeta_miniaturas, "Sin miniaturas (opcional)");
    infoCarpeta(borrador.carpeta_videos, $("#a-videos-info"));
    const est = await api.estado();
    opcionesIp($("#a-ip"), est.ips || [], CFG.ip_manual);
    irPaso(1);
    mostrar("v-asistente");
  }

  async function elegir(cual) {
    const esConfig = cual.startsWith("c-");
    const tipo = cual.replace("c-", "");
    const actual = tipo === "videos"
      ? (esConfig ? edicion.carpeta_videos : borrador.carpeta_videos)
      : (esConfig ? edicion.carpeta_miniaturas : borrador.carpeta_miniaturas);
    const ruta = await api.elegir_carpeta(actual || "");
    if (!ruta) return;
    const destino = esConfig ? edicion : borrador;
    const pref = esConfig ? "#c-" : "#a-";
    if (tipo === "videos") {
      destino.carpeta_videos = ruta;
      rellenarRuta($(pref + "videos-ruta"), ruta, "Sin elegir");
      const r = await infoCarpeta(ruta, $(pref + "videos-info"));
      if (r && r.miniaturas && !destino.carpeta_miniaturas) {
        destino.carpeta_miniaturas = r.miniaturas;
        rellenarRuta($(pref + "thumbs-ruta"), r.miniaturas, "Sin miniaturas");
      }
    } else {
      destino.carpeta_miniaturas = ruta;
      rellenarRuta($(pref + "thumbs-ruta"), ruta, "Sin miniaturas");
    }
  }

  async function siguiente() {
    if (paso === 1) {
      borrador.evento = $("#a-evento").value.trim() || "Karaoke";
      irPaso(2);
    } else if (paso === 2) {
      if (!borrador.carpeta_videos) {
        const n = $("#a-videos-info");
        n.textContent = "Elige la carpeta, o sigue sin canciones locales (solo YouTube).";
        n.className = "nota mal";
        if (!n.dataset.avisado) { n.dataset.avisado = "1"; return; }
      }
      irPaso(3);
    } else {
      borrador.ip_manual = $("#a-ip").value;
      borrador.puerto_https = Number($("#a-puerto").value) || 8443;
      $("#a-sig").disabled = true;
      const r = await api.guardar(borrador);
      $("#a-sig").disabled = false;
      CFG = r.config;
      abrirPanel(true);
    }
  }

  // ---------------------------------------------------------------- configuración
  let edicion = {};

  async function abrirConfig() {
    edicion = Object.assign({}, CFG);
    $("#c-evento").value = CFG.evento || "";
    rellenarRuta($("#c-videos-ruta"), CFG.carpeta_videos, "Sin elegir");
    rellenarRuta($("#c-thumbs-ruta"), CFG.carpeta_miniaturas, "Sin miniaturas");
    infoCarpeta(CFG.carpeta_videos, $("#c-videos-info"));
    $("#c-puerto").value = CFG.puerto_https;
    $("#c-plocal").value = CFG.puerto_local;
    $("#c-web").value = CFG.web_url;
    $("#c-auto").checked = !!CFG.arrancar_servidores_al_abrir;
    $("#c-kiosco").checked = !!CFG.tv_modo_kiosco;
    const est = await api.estado();
    opcionesIp($("#c-ip"), est.ips || [], CFG.ip_manual);
    mostrar("v-config");
  }

  async function guardarConfig() {
    Object.assign(edicion, {
      evento: $("#c-evento").value.trim() || "Karaoke",
      puerto_https: Number($("#c-puerto").value) || 8443,
      puerto_local: Number($("#c-plocal").value) || 8765,
      web_url: $("#c-web").value.trim(),
      ip_manual: $("#c-ip").value,
      arrancar_servidores_al_abrir: $("#c-auto").checked,
      tv_modo_kiosco: $("#c-kiosco").checked,
    });
    $("#c-guardar").disabled = true;
    const r = await api.guardar(edicion);
    $("#c-guardar").disabled = false;
    CFG = r.config;
    abrirPanel(false);
  }

  // ---------------------------------------------------------------- panel
  function banner(tipo, texto, boton) {
    const b = $("#p-banner");
    if (!texto) { b.className = "banner oculto"; b.innerHTML = ""; return; }
    b.className = "banner " + tipo;
    b.innerHTML = "";
    const t = document.createElement("span");
    t.className = "txt";
    t.textContent = texto;
    b.appendChild(t);
    if (boton) {
      const btn = document.createElement("button");
      btn.className = "btn";
      btn.textContent = boton.texto;
      btn.onclick = boton.accion;
      b.appendChild(btn);
    }
  }

  function fila(k, clase, detalle) {
    const li = $(`#p-estado li[data-k="${k}"]`);
    li.className = clase;
    li.querySelector("small").textContent = detalle;
  }

  function pintarEstado(e) {
    fila("servidor", e.servidor ? "ok" : (e.encendido ? "mal" : ""), e.servidor ? "Funcionando" : "Apagado");
    fila("https", e.https ? "ok" : (e.caddy ? "warn" : (e.encendido ? "mal" : "")),
      e.https ? `https://${e.ip}:${e.puerto}` : (e.caddy ? "Arrancando…" : "Apagada"));
    fila("ip", e.ip ? "ok" : "mal", e.ip ? `${e.ip}${e.ip_manual ? " (fija)" : " (automática)"}` : "Sin red: conecta el wifi o el cable");
    fila("internet", e.internet ? "ok" : "warn", e.internet ? "Conectado: YouTube y la nube disponibles" : "Sin internet: funciona en modo Solo local");
    fila("canciones", e.canciones ? "ok" : "warn",
      e.canciones ? `${e.canciones} videos` : (e.carpeta_ok ? "La carpeta está vacía" : "Sin carpeta: solo YouTube"));
    const lista = (e.lista_dispositivos || []).join(", ");
    fila("dispositivos", e.dispositivos ? "ok" : "",
      e.dispositivos ? `${e.dispositivos} conectado${e.dispositivos === 1 ? "" : "s"}${lista ? " · " + lista : ""}`
        : "Ninguno en el último minuto (en modo Nube no pasan por este PC)");

    const todo = e.servidor && e.https;
    const g = $("#p-general");
    g.textContent = todo ? "Todo en línea" : (e.encendido ? "Revisar" : "Apagado");
    g.className = "pildora " + (todo ? "ok" : (e.encendido ? "warn" : ""));
    $("#p-encender").textContent = e.encendido ? "Apagar servidores" : "Encender servidores";
    $("#p-reiniciar").disabled = !e.encendido;

    if (e.error) banner("error", e.error, { texto: "Reintentar", accion: reintentar });
    else if (e.aviso) banner("aviso", e.aviso, { texto: "Entendido", accion: () => api.limpiar_aviso() });
    else if (avisoActualizacion) banner("info", avisoActualizacion.texto, avisoActualizacion.boton);
    else banner();

    if (e.ip !== ultimoIp) { ultimoIp = e.ip; pintarCodigos(); }
  }

  async function pintarCodigos() {
    const c = await api.codigos();
    $("#p-ip").textContent = c.ip ? `${c.ip}:${c.puerto}` : "";
    ["guest", "admin", "certificado"].forEach((v) => {
      const el = $(v === "certificado" ? "#qr-cert" : "#qr-" + v);
      if (c[v]) {
        el.innerHTML = c[v].svg;
        el.classList.remove("vacio");
        el.title = c[v].url;
      } else {
        el.textContent = "Sin red";
        el.classList.add("vacio");
      }
    });
  }

  async function refrescar() {
    if (ocupado) return;
    try { pintarEstado(await api.estado()); } catch (err) { /* ventana cerrándose */ }
  }

  function empezarSondeo() { pararSondeo(); refrescar(); sondeo = setInterval(refrescar, 3000); }
  function pararSondeo() { if (sondeo) clearInterval(sondeo); sondeo = null; }

  async function conOcupado(boton, fn) {
    ocupado = true;
    const texto = boton.innerHTML;
    $$("#v-panel .btn").forEach((b) => (b.disabled = true));
    boton.textContent = "Un momento…";
    try { return await fn(); } finally {
      boton.innerHTML = texto;
      $$("#v-panel .btn").forEach((b) => (b.disabled = false));
      ocupado = false;
      await refrescar();
    }
  }

  async function reintentar() {
    await api.limpiar_aviso();
    await conOcupado($("#p-reiniciar"), () => api.reiniciar());
  }

  let avisoActualizacion = null;

  function notaVersion(texto, clase) {
    const n = $("#p-version-nota");
    n.textContent = texto;
    n.className = clase || "";
  }

  // Al abrir se revisa en silencio; con el botón (manual) siempre se muestra el resultado
  async function revisarActualizacion(manual) {
    const boton = $("#p-buscar");
    if (boton.disabled && manual) return;
    if (manual) { boton.disabled = true; notaVersion("Buscando…"); }
    let r = null;
    try { r = await api.actualizacion(); } catch (err) { /* se trata como sin conexión */ }
    if (manual) boton.disabled = false;
    if (!r || !r.ok) {
      if (manual) notaVersion("No se pudo buscar. Revisa el internet.", "mal");
      return;
    }
    if (r.nueva) {
      avisoActualizacion = {
        texto: `Hay una versión nueva del lanzador (${r.version}). Tienes la ${r.actual}.`,
        boton: { texto: "Descargar", accion: () => api.abrir_enlace(r.url) },
      };
      notaVersion(`Disponible: ${r.version}`, "ok");
      refrescar();
    } else {
      avisoActualizacion = null;
      if (manual) { notaVersion("Tienes la más reciente", "ok"); refrescar(); }
    }
  }

  async function abrirPanel(primeraVez) {
    $("#p-evento").textContent = CFG.evento || "";
    $("#p-version").textContent = "Versión " + (window.__version || "");
    ultimoIp = "";
    mostrar("v-panel");
    if (primeraVez && CFG.arrancar_servidores_al_abrir) {
      await conOcupado($("#p-encender"), () => api.encender());
    }
  }

  function enlazar() {
    $("#a-sig").onclick = siguiente;
    $("#a-atras").onclick = () => irPaso(Math.max(1, paso - 1));
    $("#a-evento").addEventListener("keydown", (e) => { if (e.key === "Enter") siguiente(); });
    $$("[data-elegir]").forEach((b) => (b.onclick = () => elegir(b.dataset.elegir)));
    $("#p-config").onclick = abrirConfig;
    $("#p-buscar").onclick = () => revisarActualizacion(true);
    $("#c-cancelar").onclick = () => abrirPanel(false);
    $("#c-guardar").onclick = guardarConfig;
    $("#c-datos").onclick = () => api.abrir_datos();
    $("#c-thumbs-quitar").onclick = () => { edicion.carpeta_miniaturas = ""; rellenarRuta($("#c-thumbs-ruta"), "", "Sin miniaturas"); };
    $("#p-encender").onclick = (ev) => conOcupado(ev.currentTarget, async () => {
      const e = await api.estado();
      return e.encendido ? api.apagar() : api.encender();
    });
    $("#p-reiniciar").onclick = (ev) => conOcupado(ev.currentTarget, () => api.reiniciar());
    const abrir = (vista) => (ev) => conOcupado(ev.currentTarget, async () => {
      const r = await api.iniciar_karaoke(vista);
      if (!r.ok) banner("error", r.error);
    });
    $("#p-iniciar").onclick = abrir("tv");
    $("#p-tele").onclick = abrir("teleprompter");
  }

  async function arrancar() {
    api = window.pywebview.api;
    enlazar();
    const info = await api.info();
    window.__version = info.version;
    CFG = info.config;
    if (!CFG.configurado) abrirAsistente();
    else abrirPanel(true);
    setTimeout(() => revisarActualizacion(false), 2500);
  }

  if (window.pywebview && window.pywebview.api) arrancar();
  else window.addEventListener("pywebviewready", arrancar, { once: true });
})();

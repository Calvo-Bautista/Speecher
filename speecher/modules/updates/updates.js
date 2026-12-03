(() => {
  const DOWNLOAD_URL = "https://github.com/Calvo-Bautista/Speecher/archive/refs/heads/main.zip";
  let mountedRoot = null;

  function openLatestVersion() {
    try {
      if (chrome?.tabs?.create) {
        chrome.tabs.create({ url: DOWNLOAD_URL });
        return;
      }
    } catch (error) {
      console.warn("Speecher Actualizaciones: no se pudo abrir con chrome.tabs.create", error);
    }

    window.open(DOWNLOAD_URL, "_blank", "noopener,noreferrer");
  }

  function mount(root) {
    if (!root || root === mountedRoot) return;
    mountedRoot = root;

    root.innerHTML = `
      <div class="updates-wrap">
        <section class="updates-intro">
          <div>
            <h2>Actualizar Speecher</h2>
            <p>Descargá la versión más reciente y seguí estos pasos para cargarla nuevamente en Chrome. El tutorial muestra el proceso completo.</p>
          </div>
          <button id="downloadLatestSpeecher" class="updates-download" type="button">Descargar última versión</button>
        </section>

        <div class="updates-grid">
          <section class="updates-card">
            <h3>Paso a paso</h3>
            <ol class="update-steps">
              <li class="update-step"><div><strong>Descargá la última versión</strong><span>Usá el botón de arriba para bajar el ZIP actualizado de Speecher.</span></div></li>
              <li class="update-step"><div><strong>Extraé el archivo ZIP</strong><span>Descomprimilo en una carpeta de tu equipo. No cargues el ZIP directamente en Chrome.</span></div></li>
              <li class="update-step"><div><strong>Abrí las extensiones de Chrome</strong><span>Ingresá a <code>chrome://extensions</code> y activá <strong>Modo de desarrollador</strong>.</span></div></li>
              <li class="update-step"><div><strong>Cargá Speecher</strong><span>Elegí <strong>Cargar extensión sin empaquetar</strong> y seleccioná la carpeta extraída que contiene <code>manifest.json</code>.</span></div></li>
            </ol>
          </section>

          <section class="updates-card">
            <h3>Video tutorial</h3>
            <video class="updates-video" controls preload="metadata" playsinline>
              <source src="modules/updates/assets/tutorial.mp4" type="video/mp4">
              Tu navegador no puede reproducir este video.
            </video>
            <p class="updates-video-note">El video queda incluido localmente dentro de Speecher y no necesita abrir un sitio externo para reproducirse.</p>
          </section>
        </div>

        <div class="updates-safety"><strong>Importante:</strong> una vez que la nueva versión esté cargada, verificá que Speecher aparezca habilitado antes de cerrar la pantalla de extensiones.</div>
      </div>
    `;

    root.querySelector("#downloadLatestSpeecher")?.addEventListener("click", openLatestVersion);
  }

  function unmount() {
    mountedRoot = null;
  }

  window.SpeecherModules = window.SpeecherModules || {};
  window.SpeecherModules.updates = { mount, unmount };
})();

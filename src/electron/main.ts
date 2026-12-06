import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";
import { join, resolve } from "node:path";
import { createLocalApp } from "../server/local.js";

app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
if (process.env.LANDWATCH_PROFILE) app.setPath("userData", resolve(process.env.LANDWATCH_PROFILE));

let window: BrowserWindow | null = null;
let local: Awaited<ReturnType<typeof createLocalApp>> | null = null;
let exported: string | null = null;

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on("second-instance", () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  void app.whenReady().then(async () => {
    app.setAppUserModelId("uz.landwatch.desktop");
    const root = app.getAppPath();
    local = await createLocalApp({
      userData: app.getPath("userData"),
      data: process.env.LANDWATCH_DATA_DIR ?? (app.isPackaged ? join(process.resourcesPath, "dataset") : join(root, "data", "new-tashkent")),
      preview: app.isPackaged ? join(process.resourcesPath, "preview") : join(root, ".pack-preview"),
      client: join(root, "dist", "web"),
    });

    const backend = local;
    const localSession = session.fromPartition("landwatch");
    await localSession.setProxy({ mode: "direct" });
    localSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    localSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
      callback({ cancel: new URL(details.url).origin !== backend.address });
    });
    localSession.webRequest.onBeforeSendHeaders({ urls: [backend.address + "/api/*"] }, (details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, "X-LandWatch-Session": backend.token } });
    });

    const mainWindow = new BrowserWindow({
      title: "LandWatch — New Tashkent",
      width: 1440, height: 900, minWidth: 1040, minHeight: 670,
      autoHideMenuBar: true, backgroundColor: "#f6f8fb", show: false,
      icon: join(root, "dist", "web", "brand", "app-icon.png"),
      webPreferences: {
        preload: join(root, "dist", "electron", "preload.cjs"), session: localSession,
        contextIsolation: true, sandbox: true,
      },
    });
    window = mainWindow;
    mainWindow.setMenuBarVisibility(false);
    const contents = mainWindow.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== backend.address) event.preventDefault();
    });

    ipcMain.handle("landwatch:open-data", async event => {
      const folder=backend.getDatasetPath();
      if(event.sender===contents && folder){const failed=await shell.openPath(folder);if(failed)throw new Error(failed);}
    });
    ipcMain.handle("landwatch:map-source", async (event, source) => {
      const urls={eox:"https://s2maps.eu/",company:"https://eox.at/",copernicus:"https://dataspace.copernicus.eu/",catalog:"https://earth-search.aws.element84.com/v1",osm:"https://www.openstreetmap.org/copyright"};
      if(event.sender===contents && typeof source==="string" && Object.hasOwn(urls,source))await shell.openExternal(urls[source as keyof typeof urls]);
    });
    ipcMain.handle("landwatch:select-data", async (event,lang) => {
      if (event.sender !== contents) return;
      const folder = await dialog.showOpenDialog(mainWindow, { title: lang==="ru"?"Выберите папку данных Sentinel-2":lang==="uz"?"Sentinel-2 ma’lumotlar jildini tanlang":"Select the Sentinel-2 data folder", properties: ["openDirectory"] });
      if (folder.canceled || !folder.filePaths[0]) return;
      await backend.selectDataset(folder.filePaths[0]);
    });
    ipcMain.handle("landwatch:export", async (event,lang) => {
      if (event.sender !== contents) return null;
      const folder = await dialog.showOpenDialog(mainWindow, { title: lang==="ru"?"Выберите папку экспорта":lang==="uz"?"Eksport jildini tanlang":"Choose an output folder", properties: ["openDirectory", "createDirectory"] });
      if (folder.canceled || !folder.filePaths[0]) return null;
      exported = await backend.exportInto(folder.filePaths[0]);
      return exported;
    });
    ipcMain.handle("landwatch:open-export", async event => {
      if (event.sender === contents && exported) await shell.openPath(exported);
    });
    mainWindow.once("ready-to-show", () => { if (!mainWindow.isDestroyed()) mainWindow.show(); });
    mainWindow.on("closed", () => { window = null; });
    try { await mainWindow.loadURL(backend.address); }
    catch (error) {
      if (!mainWindow.isDestroyed() && (error as NodeJS.ErrnoException).code !== "ERR_ABORTED") throw error;
    }
  }).catch(error => {
    dialog.showErrorBox("LandWatch", error instanceof Error ? error.message : String(error));
    app.quit();
  });
}
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => local?.close());

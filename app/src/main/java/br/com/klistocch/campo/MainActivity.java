package br.com.klistocch.campo;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Klistocch Campo: mostra a tela "Campo" do sistema (guardada dentro do app, por isso abre sem internet)
 * e conversa com o servidor da marcenaria pelo Wi-Fi. As fotos e conclusões feitas sem conexão ficam
 * guardadas no celular (dentro da própria tela) e seguem para o servidor quando a conexão volta.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PORTA = 8787;
    private static final int REQ_ARQ = 11, REQ_CAM = 12;

    private WebView web;
    private FrameLayout raiz;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> escolha;
    private WebChromeClient.FileChooserParams escolhaParams;
    private Uri fotoUri;
    private File fotoArq;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private ConnectivityManager.NetworkCallback redeCb;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("klistocch", MODE_PRIVATE);
        raiz = new FrameLayout(this);
        raiz.setBackgroundColor(0xFF7A6449);
        setContentView(raiz);
        bordas();
        criaWeb();
        web.loadUrl("https://" + HOST + "/index.html");
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        redeCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { js("window.KlNet&&KlNet.agora&&KlNet.agora()"); }
        };
        try { cm.registerDefaultNetworkCallback(redeCb); } catch (Exception ignored) { }
    }

    @Override
    protected void onResume() {
        super.onResume();
        js("window.KlNet&&KlNet.agora&&KlNet.agora()");
    }

    @Override
    protected void onDestroy() {
        try { ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(redeCb); } catch (Exception ignored) { }
        pool.shutdownNow();
        super.onDestroy();
    }

    private void bordas() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            raiz.setOnApplyWindowInsetsListener((v, ins) -> {
                android.graphics.Insets s = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(s.left, s.top, s.right, s.bottom);
                return WindowInsets.CONSUMED;
            });
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private void criaWeb() {
        web = new WebView(this);
        web.setBackgroundColor(0xFFF5F1EB);
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.addJavascriptInterface(new Ponte(), "KlApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return atende(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
                    return true;
                }
                return false;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (escolha != null) escolha.onReceiveValue(null);
                escolha = cb;
                escolhaParams = p;
                if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED && !prefs.getBoolean("negouCamera", false)) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAM);
                } else {
                    abreEscolha();
                }
                return true;
            }

            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest r) { r.deny(); }
        });
    }

    void js(final String codigo) {
        final WebView w = web;
        if (w == null) return;
        w.post(() -> { try { w.evaluateJavascript(codigo, null); } catch (Exception ignored) { } });
    }

    // ---------------- endereço do servidor ----------------
    private String base() {
        String a = prefs.getString("addr", "").trim();
        if (a.isEmpty()) return "";
        if (!a.startsWith("http://") && !a.startsWith("https://")) a = "http://" + a;
        String semEsq = a.replaceFirst("^https?://", "");
        if (!semEsq.contains(":") && a.startsWith("http://")) a = a + ":" + PORTA;
        while (a.endsWith("/")) a = a.substring(0, a.length() - 1);
        return a;
    }

    private static byte[] ler(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        return o.toByteArray();
    }

    private HttpURLConnection abre(String url, String metodo, int tConexao, int tLeitura) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(metodo);
        c.setConnectTimeout(tConexao);
        c.setReadTimeout(tLeitura);
        String k = prefs.getString("key", "").trim();
        if (!k.isEmpty()) c.setRequestProperty("X-Chave", k);
        return c;
    }

    // ---------------- telas do app e fotos do servidor ----------------
    private static final Map<String, String> TIPOS = new HashMap<>();
    static {
        TIPOS.put("html", "text/html"); TIPOS.put("js", "text/javascript"); TIPOS.put("css", "text/css");
        TIPOS.put("png", "image/png"); TIPOS.put("jpg", "image/jpeg"); TIPOS.put("webp", "image/webp");
        TIPOS.put("gif", "image/gif"); TIPOS.put("svg", "image/svg+xml"); TIPOS.put("json", "application/json");
    }

    private static WebResourceResponse vazio(int codigo) {
        return new WebResourceResponse("text/plain", "utf-8", codigo, codigo == 404 ? "Not Found" : "Error",
                new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse atende(Uri u) {
        String host = u.getHost() == null ? "" : u.getHost();
        if (!HOST.equals(host)) {
            // só as fontes do Google podem sair; o resto é bloqueado
            if (host.endsWith("googleapis.com") || host.endsWith("gstatic.com")) return null;
            return vazio(404);
        }
        String path = u.getPath() == null ? "/" : u.getPath();
        if (path.equals("/")) path = "/index.html";
        try {
            if (path.startsWith("/blob/")) return foto(path.substring(6));
            if (path.startsWith("/arquivo/")) return arquivoNaTela(path.substring(9));
            if (path.contains("..")) return vazio(404);
            String ext = path.contains(".") ? path.substring(path.lastIndexOf('.') + 1).toLowerCase() : "";
            InputStream in = getAssets().open("web" + path);
            String tipo = TIPOS.containsKey(ext) ? TIPOS.get(ext) : "application/octet-stream";
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            return new WebResourceResponse(tipo, "utf-8", 200, "OK", h, in);
        } catch (IOException e) {
            return vazio(404);
        }
    }

    /** Foto do servidor: baixa uma vez e guarda no celular, para ver de novo sem conexão. */
    private WebResourceResponse foto(String id) throws IOException {
        if (!id.matches("[a-f0-9]{16}\\.(jpg|png|webp|gif)")) return vazio(404);
        File dir = new File(getCacheDir(), "servidor-fotos");
        dir.mkdirs();
        File arq = new File(dir, id);
        String ext = id.substring(id.indexOf('.') + 1);
        String tipo = TIPOS.get(ext);
        if (!arq.exists()) {
            String b = base();
            if (b.isEmpty()) return vazio(404);
            File tmp = new File(dir, id + ".tmp");
            try {
                HttpURLConnection c = abre(b + "/blob/" + id, "GET", 4000, 30000);
                if (c.getResponseCode() != 200) return vazio(404);
                try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                }
                if (!tmp.renameTo(arq)) return vazio(404);
            } catch (IOException e) {
                tmp.delete();
                return vazio(404);
            }
        }
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "private, max-age=86400");
        return new WebResourceResponse(tipo, null, 200, "OK", h, new FileInputStream(arq));
    }

    // ---------------- arquivos do projeto (planta em PDF, imagens, SketchUp) ----------------
    private static final Map<String, String> TIPOS_ARQ = new HashMap<>();
    static {
        TIPOS_ARQ.put("pdf", "application/pdf"); TIPOS_ARQ.put("jpg", "image/jpeg"); TIPOS_ARQ.put("jpeg", "image/jpeg");
        TIPOS_ARQ.put("png", "image/png"); TIPOS_ARQ.put("webp", "image/webp"); TIPOS_ARQ.put("skp", "application/vnd.sketchup.skp");
        TIPOS_ARQ.put("dwg", "image/vnd.dwg"); TIPOS_ARQ.put("dxf", "image/vnd.dxf"); TIPOS_ARQ.put("csv", "text/csv");
        TIPOS_ARQ.put("zip", "application/zip"); TIPOS_ARQ.put("obj", "model/obj"); TIPOS_ARQ.put("dae", "model/vnd.collada+xml");
    }

    /** Baixa o arquivo uma vez e guarda no celular: depois abre sem conexão. */
    private File arquivoLocal(String id) throws IOException {
        if (!id.matches("[a-f0-9]{16}\\.[a-z0-9]{2,6}")) throw new IOException("id");
        File dir = new File(getCacheDir(), "arquivos");
        dir.mkdirs();
        File arq = new File(dir, id);
        if (arq.exists() && arq.length() > 0) return arq;
        String b = base();
        if (b.isEmpty()) throw new IOException("sem endereço");
        File tmp = new File(dir, id + ".tmp");
        try {
            HttpURLConnection c = abre(b + "/arquivo/" + id, "GET", 4000, 120000);
            if (c.getResponseCode() != 200) throw new IOException("http " + c.getResponseCode());
            try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(tmp)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            }
            if (!tmp.renameTo(arq)) throw new IOException("renomear");
            return arq;
        } catch (IOException e) {
            tmp.delete();
            throw e;
        }
    }

    private WebResourceResponse arquivoNaTela(String id) {
        try {
            File arq = arquivoLocal(id);
            String ext = id.substring(id.indexOf('.') + 1);
            String tipo = TIPOS_ARQ.containsKey(ext) ? TIPOS_ARQ.get(ext) : "application/octet-stream";
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "private, max-age=86400");
            return new WebResourceResponse(tipo, null, 200, "OK", h, new FileInputStream(arq));
        } catch (IOException e) {
            return vazio(404);
        }
    }

    private void abrirNoCelular(String id, String nome) {
        pool.execute(() -> {
            File arq;
            try { arq = arquivoLocal(id); }
            catch (IOException e) {
                js("window.KlNet&&KlNet.arquivo&&KlNet.arquivo(" + JSONObject.quote(id) + ",'erro')");
                return;
            }
            final File f = arq;
            runOnUiThread(() -> {
                String ext = id.substring(id.indexOf('.') + 1);
                String tipo = TIPOS_ARQ.containsKey(ext) ? TIPOS_ARQ.get(ext) : "application/octet-stream";
                try {
                    Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".arquivos", f);
                    android.content.Intent it = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                    it.setDataAndType(uri, tipo);
                    it.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(it); // sem app que abra este tipo: ActivityNotFoundException
                    js("window.KlNet&&KlNet.arquivo&&KlNet.arquivo(" + JSONObject.quote(id) + ",'ok')");
                } catch (Exception e) {
                    js("window.KlNet&&KlNet.arquivo&&KlNet.arquivo(" + JSONObject.quote(id) + ",'semapp')");
                }
            });
        });
    }

    // ---------------- ponte para a tela ----------------
    public class Ponte {
        @JavascriptInterface
        public String cfg() {
            try {
                JSONObject o = new JSONObject();
                o.put("addr", prefs.getString("addr", ""));
                o.put("key", prefs.getString("key", ""));
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface
        public void salvarCfg(String addr, String key) {
            prefs.edit().putString("addr", addr == null ? "" : addr.trim()).putString("key", key == null ? "" : key.trim()).apply();
        }

        /** Pedido ao servidor feito pelo app (o corpo vem em base64). A resposta volta por KlNet.done. */
        @JavascriptInterface
        public void req(final String id, final String metodo, final String caminho, final String tipo, final String corpoB64) {
            pool.execute(() -> {
                int status = 0;
                String texto = "";
                try {
                    String b = base();
                    if (b.isEmpty()) throw new IOException("sem endereço");
                    HttpURLConnection c = abre(b + caminho, metodo, 4000, 45000);
                    if (corpoB64 != null && !corpoB64.isEmpty()) {
                        byte[] corpo = android.util.Base64.decode(corpoB64, android.util.Base64.DEFAULT);
                        c.setDoOutput(true);
                        if (tipo != null && !tipo.isEmpty()) c.setRequestProperty("Content-Type", tipo);
                        c.setFixedLengthStreamingMode(corpo.length);
                        try (OutputStream o = c.getOutputStream()) { o.write(corpo); }
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    if (in != null) texto = new String(ler(in), StandardCharsets.UTF_8);
                } catch (Exception e) {
                    status = 0;
                    texto = "";
                }
                js("window.KlNet&&KlNet.done(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(texto) + ")");
            });
        }

        /** Abre um arquivo do projeto (PDF, imagem, SketchUp) no app do celular que souber abrir. */
        @JavascriptInterface
        public void abrirArquivo(String id, String nome) {
            abrirNoCelular(id == null ? "" : id, nome);
        }

        /** Procura o servidor no Wi-Fi (porta 8787 na mesma rede do celular). */
        @JavascriptInterface
        public void procurar() {
            new Thread(() -> {
                String achado = "";
                try { achado = varre(); } catch (Exception ignored) { }
                js("window.KlNet&&KlNet.achou(" + JSONObject.quote(achado) + ")");
            }).start();
        }
    }

    private String varre() throws Exception {
        List<String> prefixos = new ArrayList<>();
        Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
        while (ifs != null && ifs.hasMoreElements()) {
            NetworkInterface ni = ifs.nextElement();
            if (!ni.isUp() || ni.isLoopback()) continue;
            for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                    String ip = a.getHostAddress();
                    prefixos.add(ip.substring(0, ip.lastIndexOf('.') + 1));
                }
            }
        }
        if (prefixos.isEmpty()) return "";
        final AtomicBoolean achou = new AtomicBoolean(false);
        final String[] res = {""};
        ExecutorService ex = Executors.newFixedThreadPool(48);
        for (final String pre : prefixos) {
            for (int i = 1; i < 255; i++) {
                final String ip = pre + i;
                ex.execute(() -> {
                    if (achou.get()) return;
                    try {
                        HttpURLConnection c = (HttpURLConnection) new URL("http://" + ip + ":" + PORTA + "/api/ping").openConnection();
                        c.setConnectTimeout(500);
                        c.setReadTimeout(900);
                        if (c.getResponseCode() == 200) {
                            String t = new String(ler(c.getInputStream()), StandardCharsets.UTF_8);
                            if (t.contains("Klistocch") && achou.compareAndSet(false, true)) res[0] = ip + ":" + PORTA;
                        }
                    } catch (Exception ignored) { }
                });
            }
        }
        ex.shutdown();
        ex.awaitTermination(40, TimeUnit.SECONDS);
        return res[0];
    }

    // ---------------- câmera e arquivos (<input type=file>) ----------------
    private void abreEscolha() {
        WebChromeClient.FileChooserParams p = escolhaParams;
        Intent pega = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        if (p != null && p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) pega.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        List<Intent> extras = new ArrayList<>();
        fotoUri = null;
        fotoArq = null;
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            try {
                File d = new File(getCacheDir(), "fotos");
                d.mkdirs();
                fotoArq = new File(d, "foto_" + System.currentTimeMillis() + ".jpg");
                fotoUri = FileProvider.getUriForFile(this, getPackageName() + ".arquivos", fotoArq);
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, fotoUri)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                cam.setClipData(ClipData.newRawUri("foto", fotoUri));
                for (ResolveInfo ri : getPackageManager().queryIntentActivities(cam, PackageManager.MATCH_DEFAULT_ONLY))
                    grantUriPermission(ri.activityInfo.packageName, fotoUri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (p != null && p.isCaptureEnabled()) {
                    startActivityForResult(cam, REQ_ARQ);
                    return;
                }
                extras.add(cam);
            } catch (Exception e) {
                fotoUri = null;
                fotoArq = null;
            }
        }
        Intent ch = Intent.createChooser(pega, "Tirar foto ou escolher da galeria");
        if (!extras.isEmpty()) ch.putExtra(Intent.EXTRA_INITIAL_INTENTS, extras.toArray(new Intent[0]));
        try {
            startActivityForResult(ch, REQ_ARQ);
        } catch (ActivityNotFoundException e) {
            entrega(null);
        }
    }

    private void entrega(Uri[] r) {
        if (escolha != null) escolha.onReceiveValue(r);
        escolha = null;
        escolhaParams = null;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        super.onRequestPermissionsResult(req, perms, res);
        if (req == REQ_CAM) {
            if (res.length == 0 || res[0] != PackageManager.PERMISSION_GRANTED) prefs.edit().putBoolean("negouCamera", true).apply();
            if (escolha != null) abreEscolha();
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_ARQ) return;
        Uri[] r = null;
        if (res == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                ClipData cd = data.getClipData();
                r = new Uri[cd.getItemCount()];
                for (int i = 0; i < r.length; i++) r[i] = cd.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                r = new Uri[]{data.getData()};
            } else if (fotoArq != null && fotoArq.length() > 0) {
                r = new Uri[]{fotoUri};
            }
        }
        entrega(r);
    }

}

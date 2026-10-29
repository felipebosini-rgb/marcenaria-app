// Klistocch Servidor: janela do servidor da marcenaria (liga o servidor sem janela preta,
// mostra o endereço e a chave dos celulares e fica perto do relógio).
// Escrito em C# 5 para compilar com o compilador que já vem no Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Klistocch
{
    static class Programa
    {
        [STAThread]
        static void Main(string[] args)
        {
            bool novo;
            using (Mutex mx = new Mutex(true, "Klistocch.Servidor.Unico", out novo))
            {
                if (!novo)
                {
                    MessageBox.Show("O servidor Klistocch já está aberto. Procure o ícone perto do relógio do Windows.",
                        "Klistocch", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                bool oculto = false;
                foreach (string a in args) if (a.ToLowerInvariant() == "/minimizado") oculto = true;
                Application.Run(new Janela(oculto));
            }
        }
    }

    class Janela : Form
    {
        static readonly Color Coral = Color.FromArgb(245, 136, 108);
        static readonly Color Mostarda = Color.FromArgb(215, 204, 117);
        static readonly Color Turquesa = Color.FromArgb(92, 198, 208);
        static readonly Color Areia = Color.FromArgb(169, 143, 113);
        static readonly Color Marrom = Color.FromArgb(122, 100, 73);
        static readonly Color Fundo = Color.FromArgb(245, 241, 235);
        static readonly Color Tinta = Color.FromArgb(59, 49, 40);
        static readonly Color Tinta2 = Color.FromArgb(123, 108, 91);
        static readonly Color Linha = Color.FromArgb(221, 211, 197);
        static readonly Color Verde = Color.FromArgb(46, 157, 87);
        static readonly Color Vermelho = Color.FromArgb(192, 57, 43);

        readonly string pasta = AppDomain.CurrentDomain.BaseDirectory;
        readonly string dados = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Klistocch");
        bool oculto;
        bool saindo;
        bool avisouBandeja;
        int porta = 8787;
        string chave = "";
        Process servidor;
        StreamWriter log;
        readonly object trava = new object();
        readonly List<DateTime> partidas = new List<DateTime>();
        bool desistiu;

        NotifyIcon bandeja;
        Label lblStatus, lblLocal, lblCelulares, lblChave, lblRodape;
        Button btnAbrir, btnCopiar, btnPasta, btnSair;
        CheckBox chkInicio;
        System.Windows.Forms.Timer relogio;
        bool ligado;

        public Janela(bool iniciarOculto)
        {
            oculto = iniciarOculto;
            Directory.CreateDirectory(dados);
            Text = "Klistocch · Servidor";
            ClientSize = new Size(480, 520);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Fundo;
            ForeColor = Tinta;
            Font = new Font("Segoe UI", 10f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
            Montar();
            MontarBandeja();
            relogio = new System.Windows.Forms.Timer();
            relogio.Interval = 2500;
            relogio.Tick += delegate { Verificar(); };
            relogio.Start();
            Ligar();
        }

        protected override void SetVisibleCore(bool value)
        {
            if (oculto && !IsHandleCreated)
            {
                CreateHandle();
                value = false;
                oculto = false;
            }
            base.SetVisibleCore(value);
        }

        // ---------- interface ----------
        Label NovoLabel(string texto, int x, int y, int larg, int alt, float tam, FontStyle estilo, Color cor)
        {
            Label l = new Label();
            l.Text = texto;
            l.Location = new Point(x, y);
            l.Size = new Size(larg, alt);
            l.Font = new Font("Segoe UI", tam, estilo);
            l.ForeColor = cor;
            l.BackColor = Color.Transparent;
            Controls.Add(l);
            return l;
        }

        Button NovoBotao(string texto, int x, int y, int larg, int alt, bool principal)
        {
            Button b = new Button();
            b.Text = texto;
            b.Location = new Point(x, y);
            b.Size = new Size(larg, alt);
            b.FlatStyle = FlatStyle.Flat;
            b.Font = new Font("Segoe UI Semibold", 10f);
            b.Cursor = Cursors.Hand;
            if (principal)
            {
                b.BackColor = Marrom;
                b.ForeColor = Color.White;
                b.FlatAppearance.BorderSize = 0;
            }
            else
            {
                b.BackColor = Color.White;
                b.ForeColor = Tinta;
                b.FlatAppearance.BorderColor = Linha;
            }
            Controls.Add(b);
            return b;
        }

        void Montar()
        {
            // faixa das quatro cores da marca
            Color[] cores = new Color[] { Coral, Mostarda, Turquesa, Areia };
            for (int i = 0; i < 4; i++)
            {
                Panel p = new Panel();
                p.BackColor = cores[i];
                p.Location = new Point(i * 120, 0);
                p.Size = new Size(120, 8);
                Controls.Add(p);
            }
            NovoLabel("Klistocch", 24, 22, 300, 40, 24f, FontStyle.Bold, Marrom);
            NovoLabel("Servidor da marcenaria", 26, 62, 300, 24, 11f, FontStyle.Regular, Tinta2);
            lblStatus = NovoLabel("● Iniciando…", 24, 94, 430, 26, 11f, FontStyle.Bold, Tinta2);

            Panel cartao = new Panel();
            cartao.BackColor = Color.White;
            cartao.Location = new Point(24, 130);
            cartao.Size = new Size(432, 236);
            cartao.Paint += delegate (object o, PaintEventArgs e)
            {
                using (Pen pen = new Pen(Linha)) e.Graphics.DrawRectangle(pen, 0, 0, cartao.Width - 1, cartao.Height - 1);
            };
            Controls.Add(cartao);
            cartao.BringToFront();

            Label t1 = CartaoLabel(cartao, "Neste computador (sistema do escritório)", 16, 12, 400, 20, 9f, FontStyle.Regular, Tinta2);
            lblLocal = CartaoLabel(cartao, "http://localhost:8787", 16, 32, 400, 24, 12f, FontStyle.Bold, Marrom);
            CartaoLabel(cartao, "Nos celulares (mesmo Wi-Fi da marcenaria)", 16, 68, 400, 20, 9f, FontStyle.Regular, Tinta2);
            lblCelulares = CartaoLabel(cartao, "—", 16, 88, 400, 44, 12f, FontStyle.Bold, Tinta);
            CartaoLabel(cartao, "Chave de acesso dos celulares", 16, 142, 400, 20, 9f, FontStyle.Regular, Tinta2);
            lblChave = CartaoLabel(cartao, "······", 16, 164, 220, 40, 24f, FontStyle.Bold, Tinta);
            lblChave.Font = new Font("Consolas", 24f, FontStyle.Bold);
            btnCopiar = new Button();
            btnCopiar.Text = "Copiar";
            btnCopiar.Location = new Point(300, 170);
            btnCopiar.Size = new Size(116, 34);
            btnCopiar.FlatStyle = FlatStyle.Flat;
            btnCopiar.BackColor = Color.White;
            btnCopiar.FlatAppearance.BorderColor = Linha;
            btnCopiar.Cursor = Cursors.Hand;
            btnCopiar.Click += delegate { CopiarChave(); };
            cartao.Controls.Add(btnCopiar);
            lblLocal.Cursor = Cursors.Hand;
            lblLocal.Click += delegate { AbrirSistema(); };

            btnAbrir = NovoBotao("Abrir o sistema", 24, 382, 432, 46, true);
            btnAbrir.Click += delegate { AbrirSistema(); };
            btnPasta = NovoBotao("Pasta dos dados", 24, 438, 210, 38, false);
            btnPasta.Click += delegate { AbrirPasta(); };
            btnSair = NovoBotao("Desligar o servidor", 246, 438, 210, 38, false);
            btnSair.Click += delegate { Encerrar(); };

            chkInicio = new CheckBox();
            chkInicio.Text = "Ligar junto com o Windows";
            chkInicio.Location = new Point(24, 486);
            chkInicio.Size = new Size(260, 24);
            chkInicio.BackColor = Color.Transparent;
            PrimeiroUso();
            chkInicio.Checked = InicioLigado();
            chkInicio.CheckedChanged += delegate { DefinirInicio(chkInicio.Checked); };
            Controls.Add(chkInicio);
            lblRodape = NovoLabel("Fechar esta janela só a esconde.", 290, 488, 180, 20, 8.5f, FontStyle.Regular, Tinta2);
            lblRodape.TextAlign = ContentAlignment.MiddleRight;
        }

        Label CartaoLabel(Panel pai, string texto, int x, int y, int larg, int alt, float tam, FontStyle estilo, Color cor)
        {
            Label l = new Label();
            l.Text = texto;
            l.Location = new Point(x, y);
            l.Size = new Size(larg, alt);
            l.Font = new Font("Segoe UI", tam, estilo);
            l.ForeColor = cor;
            l.BackColor = Color.White;
            pai.Controls.Add(l);
            return l;
        }

        void MontarBandeja()
        {
            bandeja = new NotifyIcon();
            bandeja.Icon = Icon != null ? Icon : SystemIcons.Application;
            bandeja.Text = "Klistocch · Servidor";
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("Abrir esta janela", null, delegate { Mostrar(); });
            menu.Items.Add("Abrir o sistema", null, delegate { AbrirSistema(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Desligar o servidor", null, delegate { Encerrar(); });
            bandeja.ContextMenuStrip = menu;
            bandeja.DoubleClick += delegate { Mostrar(); };
            bandeja.Visible = true;
        }

        void Mostrar()
        {
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!saindo && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                if (!avisouBandeja)
                {
                    avisouBandeja = true;
                    bandeja.ShowBalloonTip(3000, "Klistocch", "O servidor continua ligado. Para desligar, use o ícone aqui perto do relógio.", ToolTipIcon.Info);
                }
                return;
            }
            // desligamento do Windows ou saída da sessão: grava os dados antes de fechar
            if (!saindo) { saindo = true; PararServidor(); }
            base.OnFormClosing(e);
        }

        // ---------- servidor ----------
        void Ligar()
        {
            if (desistiu) return;
            try
            {
                string node = Path.Combine(pasta, "node.exe");
                if (!File.Exists(node)) { Estado(false, "node.exe não encontrado. Reinstale o programa."); return; }
                if (log == null)
                {
                    try { log = new StreamWriter(Path.Combine(dados, "servidor.log"), false, new UTF8Encoding(false)); log.AutoFlush = true; } catch (Exception) { log = null; }
                }
                ProcessStartInfo psi = new ProcessStartInfo(node, "\"" + Path.Combine(pasta, "server.js") + "\"");
                psi.WorkingDirectory = pasta;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["KLISTOCCH_DADOS"] = dados;
                psi.EnvironmentVariables["KLISTOCCH_SEM_NAVEGADOR"] = "1";
                Process p = new Process();
                p.StartInfo = psi;
                p.EnableRaisingEvents = true;
                p.OutputDataReceived += delegate (object o, DataReceivedEventArgs e) { Registrar(e.Data); };
                p.ErrorDataReceived += delegate (object o, DataReceivedEventArgs e) { Registrar(e.Data); };
                p.Exited += delegate { SaiuServidor(); };
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                servidor = p;
                partidas.Add(DateTime.Now);
            }
            catch (Exception ex)
            {
                Estado(false, "Não foi possível ligar: " + ex.Message);
            }
        }

        void Registrar(string linha)
        {
            if (linha == null) return;
            lock (trava) { if (log != null) { try { log.WriteLine(linha); } catch (Exception) { } } }
        }

        void SaiuServidor()
        {
            if (saindo) return;
            try
            {
                BeginInvoke((MethodInvoker)delegate
                {
                    if (saindo) return;
                    partidas.RemoveAll(delegate (DateTime d) { return (DateTime.Now - d).TotalSeconds > 60; });
                    if (partidas.Count >= 5)
                    {
                        desistiu = true;
                        Estado(false, "O servidor parou. Veja servidor.log na pasta dos dados.");
                        return;
                    }
                    Estado(false, "Reiniciando o servidor…");
                    System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
                    t.Interval = 1500;
                    t.Tick += delegate { t.Stop(); t.Dispose(); Ligar(); };
                    t.Start();
                });
            }
            catch (Exception) { }
        }

        // pede ao servidor que grave tudo e saia; só força o fim se ele não responder
        void PararServidor()
        {
            try
            {
                if (servidor == null || servidor.HasExited) return;
                try
                {
                    HttpWebRequest r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + porta + "/api/desligar");
                    r.Method = "POST";
                    r.Timeout = 2000;
                    r.ContentLength = 0;
                    using (WebResponse w = r.GetResponse()) { }
                }
                catch (Exception) { }
                if (!servidor.WaitForExit(3000)) servidor.Kill();
            }
            catch (Exception) { }
        }

        // Desliga de verdade: some da tela na hora, grava os dados do servidor em segundo plano
        // e encerra o programa. Se algo travar, o programa sai sozinho em 8 segundos.
        System.Threading.Timer garantia;
        void Encerrar()
        {
            if (saindo && garantia != null) return;
            saindo = true;
            try { if (relogio != null) relogio.Stop(); } catch (Exception) { }
            try { bandeja.Visible = false; } catch (Exception) { }
            try { Hide(); } catch (Exception) { }
            garantia = new System.Threading.Timer(delegate { MatarServidor(); Environment.Exit(0); }, null, 8000, Timeout.Infinite);
            Thread t = new Thread(delegate ()
            {
                PararServidor();
                try { bandeja.Dispose(); } catch (Exception) { }
                Environment.Exit(0);
            });
            t.IsBackground = true;
            t.Start();
        }

        void MatarServidor()
        {
            try { if (servidor != null && !servidor.HasExited) servidor.Kill(); } catch (Exception) { }
        }

        // ---------- estado na tela ----------
        void Estado(bool ok, string texto)
        {
            ligado = ok;
            lblStatus.Text = "● " + texto;
            lblStatus.ForeColor = ok ? Verde : Vermelho;
        }

        void LerConfig()
        {
            try
            {
                string arq = Path.Combine(dados, "config.json");
                if (!File.Exists(arq)) return;
                string t = File.ReadAllText(arq, Encoding.UTF8);
                Match m = Regex.Match(t, "\"chave\"\\s*:\\s*\"(\\d+)\"");
                if (m.Success) chave = m.Groups[1].Value;
                m = Regex.Match(t, "\"chaveCampo\"\\s*:\\s*\"(\\d+)\"");
                if (m.Success) chave = m.Groups[1].Value;
                m = Regex.Match(t, "\"porta\"\\s*:\\s*(\\d+)");
                if (m.Success) porta = int.Parse(m.Groups[1].Value);
            }
            catch (Exception) { }
        }

        static List<string> Enderecos()
        {
            List<string> r = new List<string>();
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    foreach (UnicastIPAddressInformation ua in ni.GetIPProperties().UnicastAddresses)
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork) r.Add(ua.Address.ToString());
                }
            }
            catch (Exception) { }
            return r;
        }

        void Verificar()
        {
            LerConfig();
            lblLocal.Text = "http://localhost:" + porta;
            lblChave.Text = chave.Length > 0 ? chave : "······";
            List<string> ips = Enderecos();
            StringBuilder sb = new StringBuilder();
            foreach (string ip in ips) { if (sb.Length > 0) sb.Append("\r\n"); sb.Append(ip + ":" + porta); }
            lblCelulares.Text = sb.Length > 0 ? sb.ToString() : "Sem rede no momento";
            int pt = porta;
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool ok = false;
                try
                {
                    HttpWebRequest rq = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + pt + "/api/ping");
                    rq.Timeout = 1500;
                    using (HttpWebResponse rs = (HttpWebResponse)rq.GetResponse()) ok = rs.StatusCode == HttpStatusCode.OK;
                }
                catch (Exception) { ok = false; }
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        if (saindo || desistiu) return;
                        if (ok) Estado(true, "Servidor ligado");
                        else if (servidor != null && !servidor.HasExited) Estado(false, "Iniciando…");
                    });
                }
                catch (Exception) { }
            });
        }

        // ---------- ações ----------
        // abre o sistema numa janela própria (modo aplicativo do Edge: sem barra de endereço nem abas);
        // sem o Edge, cai no navegador padrão
        void AbrirSistema()
        {
            string url = "http://localhost:" + porta;
            string edge = CaminhoEdge();
            if (edge != null)
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo(edge, "--app=" + url);
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return;
                }
                catch (Exception) { }
            }
            try { Process.Start(url); } catch (Exception) { }
        }

        // msedge.exe pelo registro (App Paths), do computador ou do usuário
        static string CaminhoEdge()
        {
            string chaveApp = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe";
            foreach (RegistryKey raiz in new RegistryKey[] { Registry.LocalMachine, Registry.CurrentUser })
            {
                try
                {
                    using (RegistryKey k = raiz.OpenSubKey(chaveApp))
                    {
                        if (k == null) continue;
                        string v = k.GetValue("") as string;
                        if (!string.IsNullOrEmpty(v))
                        {
                            v = v.Trim('"');
                            if (File.Exists(v)) return v;
                        }
                    }
                }
                catch (Exception) { }
            }
            return null;
        }

        void AbrirPasta()
        {
            try { Process.Start("explorer.exe", "\"" + dados + "\""); } catch (Exception) { }
        }

        void CopiarChave()
        {
            if (chave.Length == 0) return;
            try
            {
                Clipboard.SetText(chave);
                btnCopiar.Text = "Copiada!";
                System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
                t.Interval = 1500;
                t.Tick += delegate { t.Stop(); t.Dispose(); btnCopiar.Text = "Copiar"; };
                t.Start();
            }
            catch (Exception) { }
        }

        const string ChaveRun = @"Software\Microsoft\Windows\CurrentVersion\Run";

        static bool InicioLigado()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(ChaveRun))
                    return k != null && k.GetValue("KlistocchServidor") != null;
            }
            catch (Exception) { return false; }
        }

        // Na primeira vez que esta conta do Windows abre o servidor, liga o início automático
        // para ela. O instalador roda como administrador e pode ter gravado em outra conta.
        static void PrimeiroUso()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(@"Software\Klistocch"))
                {
                    if (k == null || k.GetValue("InicioDecidido") != null) return;
                    DefinirInicio(true);
                }
            }
            catch (Exception) { }
        }

        static void DefinirInicio(bool ligar)
        {
            try
            {
                using (RegistryKey d = Registry.CurrentUser.CreateSubKey(@"Software\Klistocch"))
                    if (d != null) d.SetValue("InicioDecidido", 1);
            }
            catch (Exception) { }
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(ChaveRun, true))
                {
                    if (k == null) return;
                    if (ligar) k.SetValue("KlistocchServidor", "\"" + Application.ExecutablePath + "\" /minimizado");
                    else k.DeleteValue("KlistocchServidor", false);
                }
            }
            catch (Exception) { }
        }
    }
}

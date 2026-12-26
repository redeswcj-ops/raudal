// Un solo código para dos programas (compila con el C# 5 que trae Windows):
//  - con «carga.zip» dentro es el instalador;
//  - sin ella es el lanzador instalado, que abre la aplicación o, con /desinstalar, la quita.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Programa
{
    // ADM_PRUEBA aísla registro y accesos directos para probar sin tocar una instalación real.
    static readonly string Sufijo = string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ADM_PRUEBA")) ? "" : " (prueba)";
    static readonly string Nombre = "Raudal" + Sufijo;
    static readonly string Clave = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Raudal" + Sufijo;
    const string Exe = "Raudal.exe";
    const string Lista = "archivos.txt";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Datos = Environment.GetEnvironmentVariable("ADM_DATA") ?? Path.Combine(Local, "AdministradorDeDescargas");
    static readonly string Yo = Assembly.GetExecutingAssembly().Location;
    static string Version { get { return FileVersionInfo.GetVersionInfo(Yo).ProductVersion; } }

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool silencio = args.Contains("/silencioso");
        try
        {
            string carpeta = args.Where(a => a.StartsWith("/carpeta=")).Select(a => a.Substring(9).Trim('"')).FirstOrDefault();
            if (carpeta != null) carpeta = Path.GetFullPath(carpeta);
            if (Assembly.GetExecutingAssembly().GetManifestResourceNames().Contains("carga.zip"))
            {
                carpeta = carpeta ?? Instalada() ?? Path.Combine(Local, "Programs", "Raudal");
                if (!silencio) { Application.Run(new Ventana(carpeta)); return 0; }
                Instalar(carpeta, args.Contains("/escritorio") || File.Exists(Acceso(Environment.SpecialFolder.DesktopDirectory)),
                    args.Contains("/inicio") || File.Exists(Acceso(Environment.SpecialFolder.Startup)));
                if (args.Contains("/abrir")) Abrir(carpeta, ""); else if (args.Contains("/segundo-plano")) Abrir(carpeta, "--segundo-plano");
                return 0;
            }
            if (args.Contains("/desinstalar")) return Desinstalar(carpeta, silencio, args.Contains("/borrar-datos"));
            return Lanzar(Path.GetDirectoryName(Yo), string.Join(" ", args.Where(a => a == "--segundo-plano")));
        }
        catch (Exception e)
        {
            if (silencio) File.WriteAllText(Path.Combine(Path.GetTempPath(), "raudal-instalador.log"), e.ToString());
            else MessageBox.Show(e.Message, Nombre, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    // ---- Lanzador ----

    static int Lanzar(string dir, string extra)
    {
        var info = new ProcessStartInfo(Path.Combine(dir, "node.exe"), "\"" + Path.Combine(dir, @"bin\adm.js") + "\" " + extra)
        { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = dir };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        using (var p = Process.Start(info))
        {
            // Lectura asíncrona: el navegador puede heredar la salida y mantenerla abierta.
            var error = new StringBuilder();
            p.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (error) error.AppendLine(e.Data); };
            p.BeginErrorReadLine();
            while (!p.WaitForExit(200)) { }
            if (p.ExitCode == 0) return 0;
            Thread.Sleep(200);
            lock (error) throw new Exception("No se pudo abrir la aplicación.\n\n" + error);
        }
    }

    public static void Abrir(string dir, string extra)
    {
        Process.Start(new ProcessStartInfo(Path.Combine(dir, Exe), extra) { UseShellExecute = false, WorkingDirectory = dir });
    }

    // ---- Servicio en marcha ----

    static void PararServicio(string dir)
    {
        try
        {
            string puerto = Environment.GetEnvironmentVariable("ADM_PORT") ?? "17890", ficha = Path.Combine(Datos, "token");
            if (File.Exists(ficha))
            {
                var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + puerto + "/api/quit");
                r.Method = "POST"; r.ContentType = "application/json"; r.Timeout = 15000; r.Proxy = null;
                r.Headers["Cookie"] = "adm_" + puerto + "=" + File.ReadAllText(ficha).Trim();
                using (var s = r.GetRequestStream()) s.Write(Encoding.ASCII.GetBytes("{}"), 0, 2);
                r.GetResponse().Close();
                // Puede correr desde otra carpeta (el código fuente): si aún respondiera, la versión nueva no arrancaría.
                for (int i = 0; i < 75 && Responde(puerto); i++) Thread.Sleep(200);
            }
        }
        catch (WebException) { } // no estaba abierto
        // Cierre ordenado: hasta 15 s para que guarde las descargas; después se cierra solo lo de esta carpeta.
        for (int i = 0; i < 75 && Propios(dir).Count > 0; i++) Thread.Sleep(200);
        foreach (var p in Propios(dir)) { try { p.Kill(); p.WaitForExit(5000); } catch (InvalidOperationException) { } }
    }

    static bool Responde(string puerto)
    {
        try { using (var c = new System.Net.Sockets.TcpClient()) { c.Connect("127.0.0.1", int.Parse(puerto)); return true; } }
        catch (System.Net.Sockets.SocketException) { return false; }
    }

    static List<Process> Propios(string dir)
    {
        var rutas = new[] { Path.Combine(dir, "node.exe"), Path.Combine(dir, Exe) };
        return Process.GetProcesses().Where(p =>
        {
            try { return p.Id != Process.GetCurrentProcess().Id && rutas.Contains(p.MainModule.FileName, StringComparer.OrdinalIgnoreCase); }
            catch { return false; } // procesos de otros usuarios o del sistema
        }).ToList();
    }

    // ---- Instalar ----

    public static string Instalada()
    {
        using (var k = Registry.CurrentUser.OpenSubKey(Clave)) return k == null ? null : k.GetValue("InstallLocation") as string;
    }

    public static string Acceso(Environment.SpecialFolder donde) { return Path.Combine(Environment.GetFolderPath(donde), Nombre + ".lnk"); }

    public static void Instalar(string dir, bool escritorio, bool inicio)
    {
        string lista = Path.Combine(dir, Lista), nuevo = dir.TrimEnd('\\') + ".nuevo";
        if (Directory.Exists(dir) && !File.Exists(lista) && Directory.EnumerateFileSystemEntries(dir).Any())
            throw new Exception("La carpeta ya contiene otros archivos:\n" + dir);
        if (Directory.Exists(nuevo)) Directory.Delete(nuevo, true); // resto de una instalación interrumpida
        var archivos = new List<string>();
        try
        {
            // Primero se extrae todo aparte: si falta disco, la versión instalada sigue intacta.
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("carga.zip"))
            using (var zip = new ZipArchive(s))
                foreach (var e in zip.Entries)
                {
                    string rel = e.FullName.Replace('/', '\\'), destino = Path.Combine(nuevo, rel);
                    Directory.CreateDirectory(Path.GetDirectoryName(destino));
                    e.ExtractToFile(destino);
                    archivos.Add(rel);
                }
            PararServicio(dir);
            var viejos = File.Exists(lista) ? File.ReadAllLines(lista) : new string[0];
            Directory.CreateDirectory(dir);
            // La lista cubre lo viejo y lo nuevo durante el cambio, para poder desinstalar aunque se interrumpa.
            File.WriteAllLines(lista, viejos.Union(archivos, StringComparer.OrdinalIgnoreCase));
            foreach (var rel in archivos)
            {
                string destino = Path.Combine(dir, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(destino));
                Insistir(() => { File.Delete(destino); File.Move(Path.Combine(nuevo, rel), destino); });
            }
            Quitar(dir, viejos.Except(archivos, StringComparer.OrdinalIgnoreCase));
            File.WriteAllLines(lista, archivos);
        }
        finally { if (Directory.Exists(nuevo)) Directory.Delete(nuevo, true); }

        CrearAcceso(Environment.SpecialFolder.Programs, dir, "");
        if (escritorio) CrearAcceso(Environment.SpecialFolder.DesktopDirectory, dir, ""); else File.Delete(Acceso(Environment.SpecialFolder.DesktopDirectory));
        if (inicio) CrearAcceso(Environment.SpecialFolder.Startup, dir, "--segundo-plano"); else File.Delete(Acceso(Environment.SpecialFolder.Startup));

        string quitar = "\"" + Path.Combine(dir, Exe) + "\" /desinstalar";
        using (var k = Registry.CurrentUser.CreateSubKey(Clave))
        {
            k.SetValue("DisplayName", Nombre);
            k.SetValue("DisplayVersion", Version);
            k.SetValue("Publisher", "Raudal");
            k.SetValue("DisplayIcon", Path.Combine(dir, Exe));
            k.SetValue("InstallLocation", dir);
            k.SetValue("UninstallString", quitar);
            k.SetValue("QuietUninstallString", quitar + " /silencioso");
            k.SetValue("EstimatedSize", (int)(archivos.Sum(a => new FileInfo(Path.Combine(dir, a)).Length) / 1024), RegistryValueKind.DWord);
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    static void Insistir(Action f)
    {
        for (int i = 0; ; i++)
        {
            try { f(); return; }
            catch (Exception e)
            {
                if (!(e is IOException || e is UnauthorizedAccessException) || i == 25) throw;
                Thread.Sleep(200); // el antivirus puede retener un archivo recién escrito
            }
        }
    }

    static void CrearAcceso(Environment.SpecialFolder donde, string dir, string args)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic a = shell.CreateShortcut(Acceso(donde));
        a.TargetPath = Path.Combine(dir, Exe);
        a.Arguments = args;
        a.WorkingDirectory = dir;
        a.Save();
    }

    // ---- Desinstalar ----

    // Borra solo los archivos de la lista y las carpetas que queden vacías.
    static void Quitar(string dir, IEnumerable<string> archivos)
    {
        string raiz = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        var carpetas = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var rel in archivos.Where(a => a.Trim() != ""))
        {
            string f = Path.GetFullPath(Path.Combine(dir, rel));
            if (!f.StartsWith(raiz, StringComparison.OrdinalIgnoreCase)) continue;
            if (File.Exists(f)) Insistir(() => File.Delete(f));
            for (string c = Path.GetDirectoryName(f); c.Length > raiz.Length; c = Path.GetDirectoryName(c)) carpetas.Add(c);
        }
        foreach (var c in carpetas.OrderByDescending(c => c.Length))
            if (Directory.Exists(c) && !Directory.EnumerateFileSystemEntries(c).Any()) Directory.Delete(c);
    }

    static int Desinstalar(string dir, bool silencio, bool borrarDatos)
    {
        if (dir == null)
        {
            // Un programa no puede borrarse a sí mismo: continúa desde una copia temporal.
            dir = Path.GetDirectoryName(Yo);
            if (!File.Exists(Path.Combine(dir, Lista))) throw new Exception("Esta carpeta no es una instalación.");
            if (!silencio)
            {
                if (MessageBox.Show("¿Quieres desinstalar " + Nombre + "?\n\nLos archivos que hayas descargado no se tocan.", Nombre, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 2;
                borrarDatos = MessageBox.Show("¿Borrar también los ajustes, la lista de descargas y las contraseñas guardadas?\n\nSi vas a reinstalar, elige No.", Nombre, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
            }
            string copia = Path.Combine(Path.GetTempPath(), "adm-desinstalar-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(Yo, copia);
            Process.Start(new ProcessStartInfo(copia, "/desinstalar \"/carpeta=" + dir + "\"" + (silencio ? " /silencioso" : "") + (borrarDatos ? " /borrar-datos" : ""))
            { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            return 0;
        }
        string lista = Path.Combine(dir, Lista);
        if (!File.Exists(lista)) throw new Exception("Esta carpeta no es una instalación:\n" + dir);
        PararServicio(dir);
        Quitar(dir, File.ReadAllLines(lista));
        File.Delete(lista);
        if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        foreach (var d in new[] { Environment.SpecialFolder.Programs, Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Startup }) File.Delete(Acceso(d));
        Registry.CurrentUser.DeleteSubKeyTree(Clave, false);
        if (borrarDatos && Directory.Exists(Datos))
        {
            foreach (var f in new[] { "token", "settings.json", "usage.json", "downloads.json", "servicio.log", "clave.dpapi", "clave.dpapi.anterior", "settings.json.corrupto", "downloads.json.corrupto", "usage.json.corrupto", "settings.json.ilegible", "downloads.json.ilegible" }) File.Delete(Path.Combine(Datos, f));
            // Instalador que la aplicación bajó para actualizarse.
            var bajado = Path.Combine(Datos, "actualizacion");
            if (Directory.Exists(bajado)) Directory.Delete(bajado, true);
            if (!Directory.EnumerateFileSystemEntries(Datos).Any()) Directory.Delete(Datos);
        }
        if (!silencio) MessageBox.Show("La aplicación se ha desinstalado." + (borrarDatos ? "" : "\n\nTus ajustes siguen en:\n" + Datos), Nombre, MessageBoxButtons.OK, MessageBoxIcon.Information);
        // La copia temporal se borra cuando este proceso haya terminado.
        Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 3 127.0.0.1 >nul & del \"" + Yo + "\"") { UseShellExecute = false, CreateNoWindow = true });
        return 0;
    }

    // ---- Ventana del instalador ----

    class Ventana : Form
    {
        readonly Button ok = new Button { Dock = DockStyle.Right, AutoSize = true, Padding = new Padding(12, 4, 12, 4) };
        readonly ProgressBar barra = new ProgressBar { Dock = DockStyle.Top, Style = ProgressBarStyle.Marquee, Visible = false, Height = 14 };
        readonly Label estado = new Label { AutoSize = true, MaximumSize = new Size(440, 0), Margin = new Padding(0, 0, 0, 14) };
        readonly CheckBox escritorio = new CheckBox { Text = "Crear un acceso directo en el escritorio", AutoSize = true };
        readonly CheckBox inicio = new CheckBox { Text = "Iniciar con Windows, en segundo plano", AutoSize = true };
        readonly CheckBox abrir = new CheckBox { Text = "Abrir la aplicación al terminar", AutoSize = true, Checked = true };
        bool ocupado, hecho;

        public Ventana(string dir)
        {
            bool actualiza = File.Exists(Path.Combine(dir, Lista));
            Text = "Instalar " + Nombre + " " + Version;
            Icon = Icon.ExtractAssociatedIcon(Yo);
            Font = new Font("Segoe UI", 10);
            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(490, 300);
            Padding = new Padding(24);
            ok.Text = actualiza ? "Actualizar" : "Instalar";
            estado.Text = (actualiza ? "Se actualizará a la versión " + Version + ". Se conservan tus ajustes y las descargas a medias." : "Se instalará la versión " + Version + " solo para tu usuario.") + "\n\nCarpeta: " + dir;
            escritorio.Checked = !actualiza || File.Exists(Acceso(Environment.SpecialFolder.DesktopDirectory));
            inicio.Checked = File.Exists(Acceso(Environment.SpecialFolder.Startup));
            var cuerpo = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false };
            cuerpo.Controls.AddRange(new Control[] { estado, escritorio, inicio, abrir });
            var pie = new Panel { Dock = DockStyle.Bottom, Height = 40 };
            pie.Controls.Add(ok);
            Controls.AddRange(new Control[] { cuerpo, barra, pie });
            AcceptButton = ok;
            FormClosing += (s, e) => { if (ocupado) e.Cancel = true; };
            ok.Click += (s, e) =>
            {
                if (hecho) { Close(); return; }
                ocupado = true; ok.Enabled = escritorio.Enabled = inicio.Enabled = abrir.Enabled = false; barra.Visible = true;
                bool a = escritorio.Checked, b = inicio.Checked, c = abrir.Checked;
                Exception fallo = null;
                var hilo = new Thread(() =>
                {
                    try { Instalar(dir, a, b); if (c) Abrir(dir, ""); } catch (Exception x) { fallo = x; }
                    BeginInvoke((Action)(() =>
                    {
                        ocupado = false; barra.Visible = false; ok.Enabled = true;
                        if (fallo != null)
                        {
                            escritorio.Enabled = inicio.Enabled = abrir.Enabled = true; ok.Text = "Reintentar";
                            estado.Text = "No se pudo instalar: " + fallo.Message;
                            return;
                        }
                        hecho = true; ok.Text = "Cerrar"; escritorio.Visible = inicio.Visible = abrir.Visible = false;
                        estado.Text = "Instalación terminada.\n\nPara capturar las descargas del navegador, carga en él la extensión que está en:\n" + Path.Combine(dir, "extension");
                    }));
                });
                hilo.SetApartmentState(ApartmentState.STA); // los accesos directos usan COM
                hilo.Start();
            };
        }
    }
}

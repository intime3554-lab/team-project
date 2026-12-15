using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    internal static string LibDir;
    static Mutex instance;
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool SetDllDirectory(string path);
    [STAThread] static void Main(string[] args) {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        try {
            LibDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WooshinDowntime","runtime-1.0.4370.26");
            Directory.CreateDirectory(LibDir);
            foreach(string name in new[]{"Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll"}) {
                string path=Path.Combine(LibDir,name);
                using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
                    if(!File.Exists(path)||new FileInfo(path).Length!=s.Length) using(var f=File.Create(path))s.CopyTo(f);
                }
            }
            SetDllDirectory(LibDir);
            AppDomain.CurrentDomain.AssemblyResolve+=(s,e)=>{string p=Path.Combine(LibDir,new AssemblyName(e.Name).Name+".dll");return File.Exists(p)?Assembly.LoadFrom(p):null;};
            Run(args);
        } catch(Exception ex) { MessageBox.Show("프로그램을 시작하지 못했습니다.\n"+ex.Message,"비가동 원인 분석 프로그램",MessageBoxButtons.OK,MessageBoxIcon.Error); }
    }
    [MethodImpl(MethodImplOptions.NoInlining)] static void Run(string[] args) {
        if(args.Length>0&&args[0]=="--self-test") { ErpTests.Run(args.Length>1?args[1]:"erp-tests.txt");return; }
#if QA
        if(args.Contains("--qa-edit-demo")||args.Contains("--qa-conflict-demo")||args.Contains("--qa-layout-demo")||args.Contains("--qa-chart-demo")){Application.Run(new MainForm(args));return;}
#endif
        bool fresh;instance=new Mutex(true,"Local\\WooshinDowntimeERP8100-"+System.Security.Principal.WindowsIdentity.GetCurrent().User.Value,out fresh);if(!fresh){MessageBox.Show("비가동 원인 분석 프로그램이 이미 실행 중입니다. 기존 창을 사용해 주세요.");return;}try{Application.Run(new MainForm(args));}finally{instance.ReleaseMutex();instance.Dispose();}
    }
    internal static string Resource(string name) { using(var r=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(name),Encoding.UTF8))return r.ReadToEnd(); }
}

class DowntimeRow {
    public int row {get;set;} public string recordId {get;set;} public string bizUnit {get;set;} public string workCenter {get;set;} public string reason {get;set;} public string date {get;set;}
    public string duration {get;set;} public string durationText {get;set;} public string start {get;set;} public string end {get;set;} public string remark {get;set;}
}
class Ranking { public string Name; public int Count; public decimal Hours; }
static class Analysis {
    internal static readonly string[] Keywords={"고장","수리"};
    internal static bool Match(DowntimeRow r) { return Keywords.Any(k=>(r.reason??"").Contains(k)); }
    internal static IEnumerable<Tuple<DateTime,DateTime>> Segments(DateTime begin,DateTime finish) {
        if(begin.Date>finish.Date)throw new ArgumentException("시작일은 종료일보다 늦을 수 없습니다.");
        for(var current=begin.Date;current<=finish.Date;){
            var end=new DateTime(current.Year,current.Month,DateTime.DaysInMonth(current.Year,current.Month));if(end>finish.Date)end=finish.Date;
            yield return Tuple.Create(current,end);if(end==finish.Date)yield break;current=end.AddDays(1);
        }
    }
    internal static decimal ParseHours(string text) {
        string value=(text??"").Trim().Replace(",",""); decimal n;
        if(!decimal.TryParse(value,NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out n)||n<0)
            throw new InvalidDataException("비가동시간을 숫자로 읽지 못했습니다: "+text);
        return n;
    }
    internal static List<Ranking> Calculate(List<DowntimeRow> rows,DateTime from,DateTime to) {
        var ids=new HashSet<string>(StringComparer.Ordinal);
        foreach(var r in rows) {
            if(r.bizUnit!=null&&r.bizUnit!="2")throw new InvalidDataException("당진공장 이외의 사업단위 기록이 있습니다.");
            if(r.recordId!=null&&(r.recordId.Length==0||!ids.Add(r.recordId)))throw new InvalidDataException("누락되거나 중복된 비가동 기록번호가 있습니다. 결과를 표시하지 않습니다.");
            if(string.IsNullOrWhiteSpace(r.workCenter))throw new InvalidDataException("워크센터명이 없는 기록이 있습니다. 원본을 확인해 주세요.");
            DateTime d;string date=(r.date??"").Replace("-","").Replace("/","").Replace(".","").Trim();
            if(!DateTime.TryParseExact(date,"yyyyMMdd",CultureInfo.InvariantCulture,DateTimeStyles.None,out d)||d<from.Date||d>to.Date)
                throw new InvalidDataException("요청 기간과 다른 날짜의 기록이 있습니다. 결과를 표시하지 않습니다.");
        }
        return rows.Where(Match).GroupBy(r=>r.workCenter.Trim(),StringComparer.Ordinal).Select(g=>new Ranking{Name=g.Key,Count=g.Count(),Hours=g.Sum(r=>ParseHours(r.duration))}).OrderByDescending(r=>r.Hours).ThenByDescending(r=>r.Count).ThenBy(r=>r.Name,StringComparer.Ordinal).ToList();
    }
    internal static string FormatHours(decimal hours) {
        long minutes=(long)Math.Round(hours*60,0,MidpointRounding.AwayFromZero);
        return string.Format(CultureInfo.InvariantCulture,"{0:N2} 시간  (약 {1}시간 {2:00}분)",hours,minutes/60,minutes%60);
    }
}

class MainForm:Form {
    readonly TextBox user=new TextBox(),password=new TextBox();
    readonly Button login=new Button(),query=new Button(),cancel=new Button(),export=new Button();
    readonly DateTimePicker from=new DateTimePicker(),to=new DateTimePicker();
    readonly Label status=new Label(),summary=new Label();
    readonly Panel resultHost=new Panel();readonly Button centerView=new Button(),causeView=new Button();readonly TabControl tabs=new TabControl(); readonly TabPage resultTab=new TabPage("분석 결과"),siteTab=new TabPage("사이트 확인");
    CauseChart causeChart;readonly DataGridView grid=new DataGridView(),overallGrid=new DataGridView();readonly TabPage overallTab=new TabPage("전체 원인 순위 · 횟수순");Rectangle? queryArea;readonly WebView2 web=new WebView2();readonly ProgressBar progress=new ProgressBar();
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=64*1024*1024,RecursionLimit=100};
    readonly string adapter=Program.Resource("erp-automation.js");
    readonly string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WooshinDowntime","erp-8100-profile");
    readonly Form erpWindow=new Form();bool closingSaved,isClosing;WebView2 activeWeb;CoreWebView2Environment environment;readonly List<WebView2> popupViews=new List<WebView2>();
    CancellationTokenSource cts;bool ready,busy;string siteAlert;List<Ranking> rankings;DateTime resultFrom,resultTo;
    Dictionary<string,CenterDetails> centerDetails=new Dictionary<string,CenterDetails>(StringComparer.Ordinal);
    List<DowntimeRow> originalRows;LocalEditSession localEdits=new LocalEditSession();
    readonly string[] args;
    public MainForm(string[] launchArgs) {
        args=launchArgs;activeWeb=web;
#if QA
        int profileArg=Array.IndexOf(args,"--qa-profile");
        if(profileArg>=0&&profileArg+1<args.Length)profile=args[profileArg+1];
#endif
        Text="비가동 원인 분석 프로그램"; Width=1160;Height=810;MinimumSize=new Size(940,670);StartPosition=FormStartPosition.CenterScreen;WindowState=FormWindowState.Maximized;
        Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var layout=new TableLayoutPanel{Dock=DockStyle.Fill,RowCount=6,ColumnCount=1,Padding=new Padding(24)};
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,76));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,0));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,76));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,50));layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,46));Controls.Add(layout);
        var heading=new Label{Text="비가동 원인 분석 프로그램",Font=new Font("맑은 고딕",23,FontStyle.Bold),ForeColor=Color.FromArgb(22,38,65),Dock=DockStyle.Fill};layout.Controls.Add(heading,0,0);
        var range=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(8),BackColor=Color.White,WrapContents=true,AutoScroll=true};
        var defaults=ErpPeriods.DefaultRange(ErpPeriods.Today());DateStyle(from);DateStyle(to);from.Value=defaults.Item1;to.Value=defaults.Item2;from.AccessibleName="비가동일자 시작일";to.AccessibleName="비가동일자 종료일";
        range.Controls.Add(Lab("비가동일자",100));range.Controls.Add(Lab("시작일",65));range.Controls.Add(from);range.Controls.Add(Lab("종료일",65));range.Controls.Add(to);
        StyleButton(query,"조회 · 분석",125);query.Enabled=true;query.Click+=async(o,e)=>await Query();range.Controls.Add(query);
        cancel.Text="중단";cancel.Width=65;cancel.Height=35;cancel.Enabled=false;cancel.Click+=(o,e)=>{if(cts!=null)cts.Cancel();if(web.CoreWebView2!=null)web.CoreWebView2.Stop();};range.Controls.Add(cancel);layout.Controls.Add(range,0,2);
        summary.Text="당진공장 · 비가동명: 고장 · 수리  |  누적 비가동 시간이 긴 순서";summary.Dock=DockStyle.Fill;summary.ForeColor=Color.FromArgb(71,85,105);summary.TextAlign=ContentAlignment.MiddleLeft;layout.Controls.Add(summary,0,3);
        tabs.Dock=DockStyle.Fill;tabs.Controls.Add(resultTab);resultTab.Text="워크센터 순위 · 시간순";tabs.Controls.Add(overallTab);web.Dock=DockStyle.Fill;erpWindow.Text="ERP 로그인 · 워크센터비가동조회";erpWindow.MinimizeBox=false;erpWindow.Width=1180;erpWindow.Height=800;erpWindow.StartPosition=FormStartPosition.CenterScreen;erpWindow.Controls.Add(web);erpWindow.FormClosing+=(o,e)=>{if(!closingSaved){e.Cancel=true;erpWindow.Hide();if(busy&&cts!=null)cts.Cancel();}};
        grid.Dock=DockStyle.Fill;grid.ReadOnly=true;grid.AllowUserToAddRows=false;grid.AllowUserToDeleteRows=false;grid.RowHeadersVisible=false;grid.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;grid.BackgroundColor=Color.White;grid.BorderStyle=BorderStyle.None;grid.SelectionMode=DataGridViewSelectionMode.FullRowSelect;grid.MultiSelect=false;grid.AllowUserToResizeRows=false;grid.RowTemplate.Height=43;grid.EnableHeadersVisualStyles=false;grid.ColumnHeadersDefaultCellStyle.BackColor=Color.FromArgb(29,49,78);grid.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;grid.ColumnHeadersHeight=44;grid.ColumnHeadersHeightSizeMode=DataGridViewColumnHeadersHeightSizeMode.DisableResizing;grid.AlternatingRowsDefaultCellStyle.BackColor=Color.FromArgb(244,247,251);
        grid.Columns.Add("rank","순위");grid.Columns.Add("workcenter","워크센터명");grid.Columns.Add("count","비가동 횟수");grid.Columns.Add("time","총 비가동시간");
        grid.Columns[0].FillWeight=12;grid.Columns[1].FillWeight=52;grid.Columns[2].FillWeight=18;grid.Columns[3].FillWeight=44;foreach(DataGridViewColumn c in grid.Columns)c.SortMode=DataGridViewColumnSortMode.NotSortable;
        var causeColumn=new DataGridViewButtonColumn{Name="cause",HeaderText="비가동 원인",UseColumnTextForButtonValue=false,FillWeight=70,MinimumWidth=230,SortMode=DataGridViewColumnSortMode.NotSortable};causeColumn.DefaultCellStyle.WrapMode=DataGridViewTriState.True;grid.Columns.Add(causeColumn);grid.RowTemplate.Height=58;
        grid.CellContentClick+=(s,e)=>{if(e.RowIndex>=0&&e.ColumnIndex==grid.Columns["cause"].Index)OpenDetails(e.RowIndex);};
        grid.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Enter&&grid.CurrentCell!=null&&grid.CurrentCell.ColumnIndex==grid.Columns["cause"].Index){e.Handled=true;e.SuppressKeyPress=true;OpenDetails(grid.CurrentCell.RowIndex);}};
        resultTab.Controls.Add(grid);
        var results=new TableLayoutPanel{Dock=DockStyle.Fill,RowCount=2,ColumnCount=1};results.RowStyles.Add(new RowStyle(SizeType.Absolute,66));results.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        var switcher=new FlowLayoutPanel{Dock=DockStyle.Fill,WrapContents=true,AutoScroll=false,BackColor=Color.FromArgb(228,235,246)};
        foreach(var button in new[]{centerView,causeView}){button.Width=300;button.Height=50;button.Margin=new Padding(5,7,8,5);button.FlatStyle=FlatStyle.Flat;button.Font=new Font(Font.FontFamily,12,FontStyle.Bold);button.Cursor=Cursors.Hand;switcher.Controls.Add(button);}
        centerView.Text="워크센터 순위 · 시간순";causeView.Text="전체 원인 순위 · 횟수순";centerView.Click+=(o,e)=>SelectResults(false);causeView.Click+=(o,e)=>SelectResults(true);
        resultHost.Dock=DockStyle.Fill;grid.Parent=resultHost;overallGrid.Parent=resultHost;results.Controls.Add(switcher,0,0);results.Controls.Add(resultHost,0,1);layout.Controls.Add(results,0,4);
        overallGrid.Dock=DockStyle.Fill;overallGrid.ReadOnly=true;overallGrid.AllowUserToAddRows=false;overallGrid.AllowUserToDeleteRows=false;overallGrid.RowHeadersVisible=false;overallGrid.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;overallGrid.BackgroundColor=Color.White;overallGrid.RowTemplate.Height=42;
        overallGrid.Columns.Add("rank","순위");overallGrid.Columns.Add("cause","비가동 원인");overallGrid.Columns.Add("count","횟수");overallGrid.Columns.Add("time","누적 시간");overallGrid.Columns[1].FillWeight=220;foreach(DataGridViewColumn col in overallGrid.Columns)col.SortMode=DataGridViewColumnSortMode.NotSortable;
        var causePanel=new Panel{Dock=DockStyle.Fill,Visible=false,Name="causePanel"};resultHost.Controls.Add(causePanel);
        var chartLayout=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=2};chartLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,44));chartLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,56));chartLayout.RowStyles.Add(new RowStyle(SizeType.Percent,100));chartLayout.RowStyles.Add(new RowStyle(SizeType.Percent,0));causePanel.Controls.Add(chartLayout);
        causeChart=new CauseChart(()=>centerDetails);chartLayout.Controls.Add(overallGrid,0,0);chartLayout.Controls.Add(causeChart,1,0);
        causePanel.Resize+=(o,e)=>{chartLayout.SuspendLayout();bool narrow=causePanel.Width<1300;chartLayout.SetCellPosition(causeChart,new TableLayoutPanelCellPosition(narrow?0:1,0));chartLayout.SetCellPosition(overallGrid,new TableLayoutPanelCellPosition(0,narrow?1:0));chartLayout.ColumnStyles[0].Width=narrow?100:44;chartLayout.ColumnStyles[1].Width=narrow?0:56;chartLayout.RowStyles[0].Height=narrow?48:100;chartLayout.RowStyles[1].Height=narrow?52:0;chartLayout.ResumeLayout();};

        overallGrid.Columns.Add(new DataGridViewButtonColumn{Name="centers",HeaderText="워크센터별 발생 현황",Text="워크센터별 횟수 확인하기",UseColumnTextForButtonValue=true,MinimumWidth=240,FillWeight=180,SortMode=DataGridViewColumnSortMode.NotSortable});
        overallGrid.CellContentClick+=(o,e)=>{if(e.RowIndex>=0&&e.ColumnIndex==overallGrid.Columns["centers"].Index)OpenCauseCenters(e.RowIndex);};
        overallGrid.KeyDown+=(o,e)=>{if(e.KeyCode==Keys.Enter&&overallGrid.CurrentCell!=null&&overallGrid.CurrentCell.ColumnIndex==overallGrid.Columns["centers"].Index){e.Handled=true;e.SuppressKeyPress=true;OpenCauseCenters(overallGrid.CurrentCell.RowIndex);}};
        StyleResultTable(grid);StyleResultTable(overallGrid);
        overallGrid.DefaultCellStyle.Padding=new Padding(4,5,4,5);foreach(var name in new[]{"rank","count","time","centers"}){var col=overallGrid.Columns[name];col.AutoSizeMode=DataGridViewAutoSizeColumnMode.None;col.MinimumWidth=name=="centers"?205:50;col.Width=name=="rank"?64:name=="count"?75:name=="time"?105:205;}overallGrid.Columns["cause"].AutoSizeMode=DataGridViewAutoSizeColumnMode.Fill;overallGrid.Columns["cause"].MinimumWidth=150;overallGrid.Columns["cause"].DefaultCellStyle.WrapMode=DataGridViewTriState.True;
SelectResults(false);
        Resize+=(o,e)=>{layout.RowStyles[2].Height=ClientSize.Width<800?130:76;results.RowStyles[0].Height=ClientSize.Width<700?124:66;};
        var footer=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=3};footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,120));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,140));status.Text="기간을 선택하고 조회를 누르면 ERP에 연결합니다.";status.Dock=DockStyle.Fill;status.TextAlign=ContentAlignment.MiddleLeft;progress.Dock=DockStyle.Fill;progress.Visible=false;export.Text="결과 CSV 저장";export.Dock=DockStyle.Fill;export.Enabled=false;export.Click+=(s,e)=>Export();footer.Controls.Add(status,0,0);footer.Controls.Add(progress,1,0);footer.Controls.Add(export,2,0);layout.Controls.Add(footer,0,5);
        FormClosing+=async(o,e)=>{if(closingSaved)return;e.Cancel=true;if(isClosing)return;isClosing=true;if(cts!=null)cts.Cancel();for(int i=0;busy&&i<100;i++)await Task.Delay(50);SetBusy(true);try{await SaveSession();}catch(Exception ex){SetStatus("세션 저장 실패 · 다음 실행 시 재로그인이 필요할 수 있습니다: "+ex.Message);}closingSaved=true;foreach(var popup in popupViews)popup.Dispose();erpWindow.Close();web.Dispose();Close();};
#if QA
        Shown+=async(o,e)=>{if(args.Contains("--qa-chart-demo")){originalRows=new List<DowntimeRow>();var parts=new[]{"실린더","모터","센서","밸브","호스","펌프","스위치","베어링","체인","벨트","감속기","기어","인버터","전선","케이블","토치","팁","로봇","클램프","척","컨베이어","금형","볼트","너트","스프링"};int seq=0;for(int i=0;i<parts.Length;i++)for(int n=0;n<parts.Length-i;n++)originalRows.Add(new DowntimeRow{recordId="CH-"+(++seq),bizUnit="2",workCenter="예시 라인 "+(n%6+1),date="2026-12-11",reason="고장",remark="레이저 "+parts[i]+" 이상",duration="0.5"});Publish(originalRows.Select(LocalEditSession.Copy).ToList(),new DateTime(2026,12,11),new DateTime(2026,12,11));SelectResults(true);SetStatus("그래프 검증용 예시 데이터 · ERP 연결 없음");return;}if(args.Contains("--qa-conflict-demo")){var old=LocalEditTests.Demo()[0];var latest=LocalEditSession.Copy(old);latest.duration="3";latest.remark="유압 펌프 누유";var local=LocalEditSession.Copy(old);local.duration="0.5";local.remark="센서 미감지";var answer=OriginalChangedForm.Resolve(this,new LocalEditConflict{PreviousOriginal=old,LatestOriginal=latest,Local=local});SetStatus("검증용 원본 변경 선택: "+(answer.HasValue?answer.Value.ToString():"취소"));return;}if(args.Contains("--qa-edit-demo")){originalRows=LocalEditTests.Demo();Publish(originalRows.Select(LocalEditSession.Copy).ToList(),new DateTime(2026,12,11),new DateTime(2026,12,11));SetStatus("화면 검증용 예시 데이터 · ERP 연결 없음");SelectResults(true);return;}if(args.Contains("--qa-auto"))await Query();};
        var commands=new System.Windows.Forms.Timer{Interval=400};commands.Tick+=async(o,e)=>{string commandFile=Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"erp-qa-command.txt");if(!File.Exists(commandFile))return;string command=File.ReadAllText(commandFile).Trim();File.Delete(commandFile);if(command=="close"){Close();return;}if(command=="query"&&!busy)await Query();if(command=="snapshot"&&web.CoreWebView2!=null){var data=await Js("return {state:siteState(),menu:Array.from(document.querySelectorAll('a')).filter(e=>e.textContent.includes('워크센터비가동조회')).map(e=>e.outerHTML),frames:Array.from(document.querySelectorAll('iframe')).map(e=>({id:e.id,src:e.getAttribute('src')})),sessionKeys:Object.keys(sessionStorage)};");File.WriteAllText(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"erp-qa-snapshot.json"),json.Serialize(data),Encoding.UTF8);}};commands.Start();
#endif
    }
    void ShowErp(){
        if(!queryArea.HasValue)queryArea=Screen.FromControl(this).WorkingArea;
        var split=WindowLayout.Split(queryArea.Value);MinimumSize=new Size(400,400);WindowState=FormWindowState.Normal;Bounds=split.Item1;
        erpWindow.StartPosition=FormStartPosition.Manual;erpWindow.WindowState=FormWindowState.Normal;erpWindow.Bounds=split.Item2;
        if(!erpWindow.Visible)erpWindow.Show(this);erpWindow.Bounds=split.Item2;erpWindow.Activate();
    }
    void FinishQueryLayout(){erpWindow.Hide();queryArea=null;if(isClosing||IsDisposed)return;MinimumSize=new Size(940,670);WindowState=FormWindowState.Maximized;Activate();}
    internal void VerifyWindowLayout(Action<bool,string> check){
        var area=new Rectangle(-1920,40,1920,1040);var split=WindowLayout.Split(area);check(split.Item1.Left==-1920&&split.Item2.Left==-960&&split.Item1.Right==split.Item2.Left&&split.Item2.Right==0,"좌우 창은 같은 모니터 작업영역에 겹침 없이 배치");
        split=WindowLayout.Split(new Rectangle(0,0,1365,728));check(split.Item1.Width+split.Item2.Width==1365&&split.Item1.Height==728,"홀수 해상도에서도 좌우 작업영역 전체 사용");
        check(WindowState==FormWindowState.Maximized,"최초 창 최대화 설정");
    }


    Label Lab(string text,int width) { return new Label{Text=text,Width=width,Height=34,TextAlign=ContentAlignment.MiddleLeft,Margin=new Padding(3,0,3,0)}; }
    void DateStyle(DateTimePicker p){p.Format=DateTimePickerFormat.Custom;p.CustomFormat="yyyy-MM-dd";p.Width=140;p.Height=34;}
    void StyleButton(Button b,string text,int width){b.Text=text;b.Width=width;b.Height=35;b.FlatStyle=FlatStyle.Flat;b.BackColor=Color.FromArgb(31,99,200);b.ForeColor=Color.White;b.Margin=new Padding(12,0,3,0);}
    void SetStatus(string text){status.Text=text;}
    void SetBusy(bool value){busy=value;query.Enabled=!value;cancel.Enabled=value;from.Enabled=to.Enabled=!value;progress.Visible=value;progress.Style=ProgressBarStyle.Marquee;export.Enabled=!value&&rankings!=null&&rankings.Count>0;}
    async Task Initialize(){
        ShowErp();Directory.CreateDirectory(profile);
        if(web.CoreWebView2==null){environment=await CoreWebView2Environment.CreateAsync(null,profile);await web.EnsureCoreWebView2Async(environment);
        ConfigureWeb(web);
        await RestoreSession();}
        activeWeb=web;siteAlert=null;web.CoreWebView2.Navigate("http://58.72.235.17:8100/");
        await WaitFor(async()=>{var st=await State();return Bool(st,"login")||Bool(st,"home");},45,cts.Token);ready=true;
    }
    void ConfigureWeb(WebView2 view){
        view.CoreWebView2.Settings.IsPasswordAutosaveEnabled=false;view.CoreWebView2.Settings.IsGeneralAutofillEnabled=false;
        view.CoreWebView2.PermissionRequested+=(o,e)=>e.State=CoreWebView2PermissionState.Deny;
        view.CoreWebView2.ScriptDialogOpening+=(o,e)=>{if(e.Kind==CoreWebView2ScriptDialogKind.Alert){siteAlert=e.Message;e.Accept();}else if(e.Kind==CoreWebView2ScriptDialogKind.Beforeunload)e.Accept();};
        view.CoreWebView2.NavigationStarting+=(o,e)=>{Uri uri;if(e.Uri=="about:blank")return;if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)||uri.Scheme!="http"||uri.Host!="58.72.235.17"||uri.Port!=8100){e.Cancel=true;SetStatus("대상 ERP 외부 이동을 차단했습니다.");}};
        view.CoreWebView2.NewWindowRequested+=async(o,e)=>{var hold=e.GetDeferral();try{Uri uri;if(e.Uri!="about:blank"&&(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)||uri.Scheme!="http"||uri.Host!="58.72.235.17"||uri.Port!=8100)){e.Handled=true;return;}var popup=new WebView2{Dock=DockStyle.Fill};popupViews.Add(popup);erpWindow.Controls.Add(popup);popup.BringToFront();await popup.EnsureCoreWebView2Async(environment);ConfigureWeb(popup);e.NewWindow=popup.CoreWebView2;e.Handled=true;activeWeb=popup;}catch(Exception ex){e.Handled=true;SetStatus("ERP 화면 연결 실패 · "+ex.Message);}finally{hold.Complete();}};
    }
    string SessionFile{get{return Path.Combine(profile,"session.dat");}}
    async Task SaveSession(){if(web.CoreWebView2==null)return;var cookies=await web.CoreWebView2.CookieManager.GetCookiesAsync("http://58.72.235.17:8100/");var saved=cookies.Where(c=>c.Domain.TrimStart('.')=="58.72.235.17").Select(c=>new SavedCookie{Name=c.Name,Value=c.Value,Domain=c.Domain,Path=c.Path,HttpOnly=c.IsHttpOnly,Secure=c.IsSecure,Session=c.IsSession,Expires=c.IsSession?DateTime.MinValue:c.Expires,SameSite=(int)c.SameSite}).ToList();SessionStorage.Write(SessionFile,json.Serialize(saved));}
    async Task RestoreSession(){string text=SessionStorage.Read(SessionFile);if(text==null)return;var existing=await web.CoreWebView2.CookieManager.GetCookiesAsync("http://58.72.235.17:8100/");foreach(var c in json.Deserialize<List<SavedCookie>>(text)){if(c.Domain.TrimStart('.')!="58.72.235.17"||(!c.Session&&c.Expires<=DateTime.Now))continue;var cookie=web.CoreWebView2.CookieManager.CreateCookie(c.Name,c.Value,c.Domain,c.Path);cookie.IsHttpOnly=c.HttpOnly;cookie.IsSecure=c.Secure;cookie.SameSite=(CoreWebView2CookieSameSiteKind)c.SameSite;if(!c.Session)cookie.Expires=c.Expires;web.CoreWebView2.CookieManager.AddOrUpdateCookie(cookie);}}
    async Task<object> Js(string body){
        string script=adapter;
#if QA
        string overrideFile=Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"..","erp-automation.js");if(File.Exists(overrideFile))script=File.ReadAllText(overrideFile,Encoding.UTF8);
#endif

        string result=await activeWeb.CoreWebView2.ExecuteScriptAsync("(()=>{try{"+script+"\nreturn {ok:true,value:(()=>{"+body+"})()};}catch(e){return {ok:false,error:String(e.message||e)}}})()");var r=json.Deserialize<Dictionary<string,object>>(result);if(r==null||!Bool(r,"ok"))throw new InvalidOperationException(r==null?"사이트 응답이 없습니다.":Convert.ToString(r["error"]));return r.ContainsKey("value")?r["value"]:null;}
    async Task<Dictionary<string,object>> State(){return (Dictionary<string,object>)await Js("return siteState();");}
    static bool Bool(Dictionary<string,object> d,string k){return d.ContainsKey(k)&&d[k] is bool&&(bool)d[k];}
    async Task WaitFor(Func<Task<bool>> fn,int seconds,CancellationToken token){var end=DateTime.UtcNow.AddSeconds(seconds);while(DateTime.UtcNow<end){token.ThrowIfCancellationRequested();try{if(await fn())return;}catch(InvalidOperationException){ }await Task.Delay(350,token);}throw new TimeoutException("사이트 응답 대기 시간이 초과되었습니다. ERP 창의 로그인 상태와 안내 메시지를 확인해 주세요.");}
    async Task OpenPage(CancellationToken token){await Js("return openWorkPage();");await WaitFor(async()=>Bool(await State(),"ready"),45,token);}
    static void StyleResultTable(DataGridView table){
        table.EnableHeadersVisualStyles=false;table.BorderStyle=BorderStyle.None;table.CellBorderStyle=DataGridViewCellBorderStyle.SingleHorizontal;table.GridColor=Color.FromArgb(225,232,242);table.BackgroundColor=Color.White;table.ColumnHeadersHeight=48;table.ColumnHeadersHeightSizeMode=DataGridViewColumnHeadersHeightSizeMode.DisableResizing;table.ColumnHeadersDefaultCellStyle.BackColor=Color.FromArgb(29,49,78);table.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;table.ColumnHeadersDefaultCellStyle.Font=new Font("맑은 고딕",10,FontStyle.Bold);table.ColumnHeadersDefaultCellStyle.Padding=new Padding(8);table.DefaultCellStyle.Font=new Font("맑은 고딕",10);table.DefaultCellStyle.Padding=new Padding(8,5,8,5);table.DefaultCellStyle.SelectionBackColor=Color.FromArgb(218,232,255);table.DefaultCellStyle.SelectionForeColor=Color.FromArgb(22,45,80);table.AlternatingRowsDefaultCellStyle.BackColor=Color.FromArgb(245,248,253);table.RowTemplate.Height=58;table.SelectionMode=DataGridViewSelectionMode.FullRowSelect;table.MultiSelect=false;
        foreach(DataGridViewColumn col in table.Columns){if(col.Name=="count"||col.Name=="time")col.DefaultCellStyle.Alignment=DataGridViewContentAlignment.MiddleRight;if(col.Name=="rank"){col.FillWeight=24;col.MinimumWidth=58;col.DefaultCellStyle.Alignment=DataGridViewContentAlignment.MiddleCenter;col.DefaultCellStyle.Font=new Font("맑은 고딕",12,FontStyle.Bold);col.DefaultCellStyle.ForeColor=Color.FromArgb(31,99,200);}if(col is DataGridViewButtonColumn){((DataGridViewButtonColumn)col).FlatStyle=FlatStyle.Flat;col.DefaultCellStyle.BackColor=Color.FromArgb(233,240,253);col.DefaultCellStyle.ForeColor=Color.FromArgb(31,87,175);}}
    }
    void SelectResults(bool causes){
        var panel=resultHost.Controls["causePanel"];if(panel!=null){panel.Visible=causes;if(causes)panel.BringToFront();}grid.Visible=!causes;if(!causes)grid.BringToFront();
        foreach(var pair in new[]{Tuple.Create(centerView,!causes),Tuple.Create(causeView,causes)}){pair.Item1.BackColor=pair.Item2?Color.FromArgb(31,99,200):Color.White;pair.Item1.ForeColor=pair.Item2?Color.White:Color.FromArgb(29,49,78);pair.Item1.FlatAppearance.BorderColor=pair.Item2?Color.FromArgb(31,99,200):Color.FromArgb(154,174,202);pair.Item1.AccessibleDescription=pair.Item2?"선택된 결과 화면":"누르면 결과 화면 전환";}
    }
    void OpenCauseCenters(int row){
        if(busy||originalRows==null||row<0||row>=overallGrid.Rows.Count)return;
        string key=Convert.ToString(overallGrid.Rows[row].Tag);OpenCauseKey(key);}
    void OpenCauseKey(string key){if(busy||originalRows==null)return;var cause=CauseAnalysis.Overall(centerDetails).FirstOrDefault(c=>c.Key==key);if(cause==null)return;
        using(var dialog=new CauseWorkCenterForm(key,cause.Name,()=>centerDetails,id=>LocalEditSession.Copy(originalRows.First(r=>r.recordId==id)),id=>localEdits.Has(originalRows.First(r=>r.recordId==id)),ApplyLocalEdit,resultFrom,resultTo))dialog.ShowDialog(this);
    }
    void OpenDetails(int row){if(busy||rankings==null||row<0||row>=rankings.Count||originalRows==null)return;string name=rankings[row].Name;if(!centerDetails.ContainsKey(name))return;using(var dialog=new LocalCauseDetailsForm(()=>centerDetails[name],id=>LocalEditSession.Copy(originalRows.First(r=>r.recordId==id)),id=>localEdits.Has(originalRows.First(r=>r.recordId==id)),ApplyLocalEdit,resultFrom,resultTo))dialog.ShowDialog(this);}
    void ApplyLocalEdit(string id,string remark,decimal? hours){if(busy||originalRows==null)throw new InvalidOperationException("조회가 완료된 기록만 수정할 수 있습니다.");var original=originalRows.First(r=>r.recordId==id);var staged=localEdits.Fork();if(hours.HasValue)staged.Set(original,remark,hours.Value);else staged.Reset(original);var working=staged.Apply(originalRows);var testRanks=Analysis.Calculate(working,resultFrom,resultTo);CauseAnalysis.Validate(testRanks,CauseAnalysis.Build(working));Analysis.FormatHours(testRanks.Sum(r=>r.Hours));localEdits=staged;Publish(working,resultFrom,resultTo);}
    internal void VerifyFilteredCenterEdit(Action<bool,string> check){
        originalRows=LocalEditTests.Demo();var day=new DateTime(2026,12,11);Publish(originalRows.Select(LocalEditSession.Copy).ToList(),day,day);string key=CauseAnalysis.Classify("실린더").Key;
        using(var form=new LocalCauseDetailsForm(()=>CauseCenters.Filter(centerDetails,"검증 설비 A",key,"실린더 문제"),id=>LocalEditSession.Copy(originalRows.First(r=>r.recordId==id)),id=>localEdits.Has(originalRows.First(r=>r.recordId==id)),ApplyLocalEdit,day,day,"QA-1"))form.VerifyFilteredEdit(check);
        check(CauseCenters.Build(centerDetails,key).Count==0&&CauseCenters.Build(centerDetails,CauseAnalysis.Classify("센서").Key).Sum(r=>r.Count)==2&&originalRows[0].remark=="실린더 누유","새 상세 편집에서 메인 원인 분포·합계 갱신과 원본 보존");
    }
    void ClearResults(){rankings=null;originalRows=null;centerDetails.Clear();grid.Rows.Clear();overallGrid.Rows.Clear();if(causeChart!=null)causeChart.RefreshData();export.Enabled=false;}
    internal static string CausePreview(string text){text=CauseAnalysis.Normalize(text);var info=new StringInfo(text);return info.LengthInTextElements>16?info.SubstringByTextElements(0,16)+"…":text;}
    internal void VerifyResultLifecycle(Action<bool,string> check){SelectResults(true);check(causeView.BackColor==Color.FromArgb(31,99,200)&&centerView.BackColor==Color.White,"결과 전환 버튼 선택 색상 동기화");SelectResults(false);var day=new DateTime(2026,1,26);Publish(CauseTests.Demo(),day,day);check(centerDetails.Count==2&&grid.Rows.Count==2,"조회별 상세 자료 연결");check(overallGrid.Columns["centers"] is DataGridViewButtonColumn&&overallGrid.Rows.Cast<DataGridViewRow>().All(r=>r.Tag!=null),"전체 원인의 확인 버튼과 원인 Key 연결");ClearResults();check(rankings==null&&centerDetails.Count==0&&grid.Rows.Count==0&&!export.Enabled,"새 조회·실패 때 이전 결과와 상세 자료 제거");}
    internal void VerifyLocalEditIntegration(Action<bool,string> check){originalRows=LocalEditTests.Demo();var day=new DateTime(2026,12,11);Publish(originalRows.Select(LocalEditSession.Copy).ToList(),day,day);ApplyLocalEdit("QA-1","센서 미감지",0.5m);check(rankings[0].Name=="검증 설비 B"&&centerDetails["검증 설비 A"].Representative=="센서 문제","상세 편집 적용에서 메인 순위·대표 원인 연동");check(summary.Text.Contains("프로그램 내 수정 1건")&&ResultCsv(rankings,centerDetails).Contains(",0.5,"),"메인 수정 표시와 CSV 연동");check(originalRows[0].duration=="2"&&originalRows[0].remark=="실린더 누유"&&web.CoreWebView2==null,"편집 적용은 ERP 원본·브라우저에 접근하지 않음");bool failed=false;try{ApplyLocalEdit("QA-1","잘못된 큰 값",decimal.MaxValue);}catch(OverflowException){failed=true;}check(failed&&centerDetails["검증 설비 A"].Records[0].Hours==0.5m,"합산·표시 범위를 벗어난 시간은 변경 없이 거부");ApplyLocalEdit("QA-1","",null);check(localEdits.Count==0&&rankings[0].Name=="검증 설비 A"&&web.CoreWebView2==null,"원본 되돌리기에서 메인 복원·ERP 접근 없음");ApplyLocalEdit("QA-1","센서 미감지",0.5m);ClearResults();check(localEdits.Count==1,"조회 결과 초기화 후에도 실행 중 수정값 유지");}
    void Publish(List<DowntimeRow> rows,DateTime begin,DateTime finish){
        var result=Analysis.Calculate(rows,begin,finish);var details=CauseAnalysis.Build(rows);CauseAnalysis.Validate(result,details);
        rankings=result;centerDetails=details;resultFrom=begin;resultTo=finish;grid.Rows.Clear();overallGrid.Rows.Clear();
        int causeRank=0;foreach(var cause in CauseAnalysis.Overall(details)){int row=overallGrid.Rows.Add(CauseAnalysis.RankLabel(cause,ref causeRank),cause.Name,cause.Count.ToString("N0")+"회",cause.Hours.ToString("N2")+" 시간");overallGrid.Rows[row].Tag=cause.Key;if(cause.Excluded)overallGrid.Rows[row].DefaultCellStyle.ForeColor=Color.DimGray;}
        foreach(var r in result){string cause=details[r.Name].Representative;int index=grid.Rows.Add(grid.Rows.Count+1,r.Name,r.Count.ToString("N0")+"회",r.Hours.ToString("N2")+" 시간",CausePreview(cause)+"\n비가동 확인");grid.Rows[index].Cells["cause"].ToolTipText=cause+"\n비가동 확인: 원인별 요약과 전체 대상 기록 열기";}
        summary.Text=string.Format("{0:yyyy-MM-dd} ~ {1:yyyy-MM-dd} · 당진공장 · 전체 {2:N0}건 / 키워드 일치 {3:N0}건 · {4:N0}개 워크센터",begin,finish,rows.Count,result.Sum(x=>x.Count),result.Count);
        if(originalRows!=null){int changed=rows.Count(r=>localEdits.Has(r));if(changed>0)summary.Text+=" · 프로그램 내 수정 "+changed.ToString("N0")+"건 (ERP 미반영)";}
        causeChart.RefreshData();
        SelectResults(causeView.BackColor==Color.FromArgb(31,99,200));export.Enabled=result.Count>0;SetStatus(rows.Count==0?"조회 완료 · 해당 기간 원본 기록이 없습니다.":result.Count==0?"조회 완료 · 조건에 맞는 비가동 기록이 없습니다.":"분석 완료 · 총 "+Analysis.FormatHours(result.Sum(x=>x.Hours)));
    }
    async Task Query(){if(busy)return;
#if QA
        if(args.Contains("--qa-layout-demo")){SetBusy(true);web.Visible=false;var note=new Label{Text="창 배치 검증용 ERP 예시 · 실제 ERP 연결 없음",Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter};erpWindow.Controls.Add(note);ShowErp();await Task.Delay(12000);FinishQueryLayout();SetBusy(false);return;}
#endif
        if(from.Value.Date>to.Value.Date){MessageBox.Show("시작일은 종료일보다 늦을 수 없습니다.");return;}SetBusy(true);cts=new CancellationTokenSource();ClearResults();summary.Text="선택 기간 조회 중…";siteAlert=null;
        web.Enabled=true;
        try{
            if(!ready)await Initialize();ShowErp();
            var initial=await State();
            if(!Bool(initial,"home")){ShowErp();erpWindow.Activate();SetStatus("ERP 창에서 직접 로그인해 주세요. 로그인 후 선택 기간을 자동 조회합니다.");await WaitFor(async()=>Bool(await State(),"home"),1800,cts.Token);siteAlert=null;await SaveSession();}
            web.Enabled=false;if(activeWeb!=web)activeWeb.Enabled=false;
            await OpenPage(cts.Token);var begin=from.Value.Date;var finish=to.Value.Date;
            var rows=new List<DowntimeRow>();
            foreach(var interval in Analysis.Segments(begin,finish)){
                var segment=interval.Item1;var segmentEnd=interval.Item2;
                summary.Text=string.Format("기간 조회: {0:yyyy-MM-dd} ~ {1:yyyy-MM-dd} · 누적 {2:N0}건",segment,segmentEnd,rows.Count);
                rows.AddRange(await FetchRange(segment,segmentEnd,cts.Token));
            }
            int total=rows.Count;
            Analysis.Calculate(rows,begin,finish);
            var merged=localEdits.Merge(rows,conflict=>OriginalChangedForm.Resolve(this,conflict));
            originalRows=rows.Select(LocalEditSession.Copy).ToList();Publish(merged,begin,finish);await SaveSession();
#if QA
            if(args.Contains("--inspect"))File.WriteAllText(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"cause-analysis-inspect.json"),json.Serialize(new {rows=rows,rankings=rankings,from=begin.ToString("yyyy-MM-dd"),to=finish.ToString("yyyy-MM-dd")}),Encoding.UTF8);
#endif
        }catch(OperationCanceledException){ClearResults();summary.Text="조회가 중단되었습니다. 결과를 다시 조회해 주세요.";SetStatus("중단됨");}
        catch(Exception ex){ClearResults();ready=web.CoreWebView2!=null;if(!isClosing){summary.Text="조회 또는 분석에 실패했습니다. 결과를 표시하지 않습니다.";ShowErp();ShowError("조회 실패",ex);}}
        finally{busy=false;if(!IsDisposed&&!closingSaved){web.Enabled=true;if(activeWeb!=web)activeWeb.Enabled=true;if(!isClosing){SetBusy(false);FinishQueryLayout();}}}
    }
    async Task<List<DowntimeRow>> FetchRange(DateTime begin,DateTime finish,CancellationToken token){
            token.ThrowIfCancellationRequested();
            SetStatus("당진공장 기간 설정 중…");await Js("return prepareQuery("+json.Serialize(begin.ToString("yyyy-MM-dd"))+","+json.Serialize(finish.ToString("yyyy-MM-dd"))+");");
            SetStatus("사이트에서 비가동 기록 조회 중…");await Js("return clickQuery();");
            await Task.Delay(500,token);
            await WaitFor(async()=>{var state=(Dictionary<string,object>)await Js("return queryState();");if(!string.IsNullOrEmpty(siteAlert))throw new ApplicationException("사이트 안내: "+siteAlert);if(Bool(state,"lost"))throw new ApplicationException("조회 세션이 종료되었습니다.");if(Bool(state,"blocked"))throw new ApplicationException("사이트에 조회 제한 안내가 있습니다. 기간을 줄여 다시 조회해 주세요.");var errors=state["errors"] as object[];if(errors!=null&&errors.Length>0)throw new ApplicationException("조회 통신이 실패했습니다. 결과를 표시하지 않습니다.");if(Bool(state,"queryFinished")&&(!Bool(state,"hasResponse")||!string.IsNullOrEmpty(Convert.ToString(state["methodError"]))))throw new ApplicationException("사이트 조회 처리가 정상 완료되지 않았습니다. ERP 창의 안내를 확인해 주세요.");return Bool(state,"queryFinished")&&Bool(state,"hasResponse")&&Convert.ToInt32(state["started"])>0&&Convert.ToInt32(state["pending"])==0&&Convert.ToInt32(state["finished"])>0;},120,token);
            var rows=new List<DowntimeRow>();int total=-1;
            for(int offset=0;total<0||offset<total;offset+=1000){token.ThrowIfCancellationRequested();var part=(Dictionary<string,object>)await Js("return extractRows("+offset+",1000);");int count=Convert.ToInt32(part["count"]);if(total>=0&&total!=count)throw new ApplicationException("조회 데이터가 바뀌었습니다. 다시 조회해 주세요.");total=count;
#if QA
                if(offset==0&&args.Contains("--inspect"))File.WriteAllText(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"schema-inspect.json"),json.Serialize(part),Encoding.UTF8);
#endif
                var batch=json.Deserialize<List<DowntimeRow>>(json.Serialize(part["rows"]));rows.AddRange(batch);SetStatus(string.Format("전체 기록 읽는 중… {0:N0} / {1:N0}",rows.Count,total));if(total==0)break;await Task.Delay(1,token);
            }
            if(rows.Count!=total)throw new ApplicationException("전체 기록 수가 맞지 않아 분석을 중단했습니다.");
            Analysis.Calculate(rows,begin,finish);return rows;
    }
    void ShowError(string title,Exception ex){SetStatus(title+" · "+ex.Message);MessageBox.Show(ex.Message,title,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
    internal static string CsvText(string text){text=text??"";if(text.Length>0&&"=+-@\t\r\n".Contains(text[0]))text="'"+text;return "\""+text.Replace("\"","\"\"")+"\"";}
    internal static string ResultCsv(List<Ranking> ranks,Dictionary<string,CenterDetails> details){var s=new StringBuilder("순위,워크센터명,비가동횟수,총비가동시간(시간),비가동 원인\r\n");for(int i=0;i<ranks.Count;i++){var r=ranks[i];s.AppendFormat(CultureInfo.InvariantCulture,"{0},{1},{2},{3},{4}\r\n",i+1,CsvText(r.Name),r.Count,r.Hours,CsvText(details[r.Name].Representative));}s.Append("\r\n전체 원인 순위(횟수순),비가동 원인,횟수,누적 시간(시간)\r\n");int causeRank=0;foreach(var cause in CauseAnalysis.Overall(details))s.AppendFormat(CultureInfo.InvariantCulture,"{0},{1},{2},{3}\r\n",CauseAnalysis.RankLabel(cause,ref causeRank),CsvText(cause.Name),cause.Count,cause.Hours);
        s.Append("\r\n워크센터명,원인 순위(횟수순),비가동 원인,횟수,누적 시간(시간)\r\n");foreach(var r in ranks){causeRank=0;foreach(var cause in details[r.Name].Causes)s.AppendFormat(CultureInfo.InvariantCulture,"{0},{1},{2},{3},{4}\r\n",CsvText(r.Name),CauseAnalysis.RankLabel(cause,ref causeRank),CsvText(cause.Name),cause.Count,cause.Hours);}return s.ToString();}
    void Export(){if(rankings==null)return;using(var dlg=new SaveFileDialog{Filter="CSV 파일|*.csv",FileName="우신공업_비가동_"+resultFrom.ToString("yyyyMMdd")+"_"+resultTo.ToString("yyyyMMdd")+".csv"}){if(dlg.ShowDialog()!=DialogResult.OK)return;try{File.WriteAllText(dlg.FileName,ResultCsv(rankings,centerDetails),new UTF8Encoding(true));SetStatus("결과 CSV를 저장했습니다.");}catch(Exception ex){ShowError("저장 실패",ex);}}}
}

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
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    internal static string LibDir;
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
        } catch(Exception ex) { MessageBox.Show("프로그램을 시작하지 못했습니다.\n"+ex.Message,"우신공업 비가동 설비 목록",MessageBoxButtons.OK,MessageBoxIcon.Error); }
    }
    [MethodImpl(MethodImplOptions.NoInlining)] static void Run(string[] args) {
        if(args.Length>0&&args[0]=="--self-test") { Tests.Run(args.Length>1?args[1]:"self-test.txt");return; }
        Application.Run(new MainForm(args));
    }
    internal static string Resource(string name) { using(var r=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(name),Encoding.UTF8))return r.ReadToEnd(); }
}

class DowntimeRow {
    public int row {get;set;} public string recordId {get;set;} public string bizUnit {get;set;} public string workCenter {get;set;} public string reason {get;set;} public string date {get;set;}
    public string duration {get;set;} public string durationText {get;set;} public string start {get;set;} public string end {get;set;} public string remark {get;set;}
}
class Ranking { public string Name; public int Count; public decimal Hours; }
static class Analysis {
    internal static readonly string[] Keywords={"고장","점검","교체","수리"};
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
    readonly TabControl tabs=new TabControl(); readonly TabPage resultTab=new TabPage("분석 결과"),siteTab=new TabPage("사이트 확인");
    readonly DataGridView grid=new DataGridView();readonly WebView2 web=new WebView2();readonly ProgressBar progress=new ProgressBar();
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=64*1024*1024,RecursionLimit=100};
    readonly string adapter=Program.Resource("automation.js");
    readonly string profile=Path.Combine(Path.GetTempPath(),"WooshinDowntime",Guid.NewGuid().ToString("N"));
    CancellationTokenSource cts;bool ready,busy;string siteAlert;List<Ranking> rankings;DateTime resultFrom,resultTo;
    Dictionary<string,CenterDetails> centerDetails=new Dictionary<string,CenterDetails>(StringComparer.Ordinal);
    readonly string[] args;
    public MainForm(string[] launchArgs) {
        args=launchArgs;
#if QA
        int profileArg=Array.IndexOf(args,"--qa-profile");
        if(profileArg>=0&&profileArg+1<args.Length)profile=args[profileArg+1];
#endif
        Text="우신공업 비가동 설비 목록"; Width=1160;Height=810;MinimumSize=new Size(940,670);StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var layout=new TableLayoutPanel{Dock=DockStyle.Fill,RowCount=6,ColumnCount=1,Padding=new Padding(24)};
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,76));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,82));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,76));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,50));layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,46));Controls.Add(layout);
        var heading=new Label{Text="우신공업 비가동 설비 목록",Font=new Font("맑은 고딕",23,FontStyle.Bold),ForeColor=Color.FromArgb(22,38,65),Dock=DockStyle.Fill};layout.Controls.Add(heading,0,0);
        var auth=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(10),BackColor=Color.White,WrapContents=false};
        auth.Controls.Add(Lab("아이디",70));user.Width=165;auth.Controls.Add(user);auth.Controls.Add(Lab("비밀번호",85));password.Width=165;password.UseSystemPasswordChar=true;auth.Controls.Add(password);
        StyleButton(login,"로그인",115);login.Click+=async(s,e)=>await Login();auth.Controls.Add(login);
        var manual=new Button{Text="사이트에서 로그인",Width=155,Height=34,FlatStyle=FlatStyle.Flat,Margin=new Padding(12,0,0,0)};manual.Click+=async(s,e)=>{tabs.SelectedTab=siteTab; await ManualLogin();};auth.Controls.Add(manual);layout.Controls.Add(auth,0,1);
        var range=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(10,15,10,10),BackColor=Color.White,WrapContents=false};
        range.Controls.Add(Lab("당진공장",100));range.Controls.Add(Lab("시작일",65));DateStyle(from);from.Value=DateTime.Today.AddDays(-7);range.Controls.Add(from);range.Controls.Add(Lab("종료일",65));DateStyle(to);range.Controls.Add(to);
        StyleButton(query,"조회 · 분석",125);query.Enabled=false;query.Click+=async(s,e)=>await Query();range.Controls.Add(query);
        cancel.Text="중단";cancel.Width=70;cancel.Height=34;cancel.Enabled=false;cancel.Click+=(s,e)=>{if(cts!=null)cts.Cancel();if(web.CoreWebView2!=null)web.CoreWebView2.Stop();};range.Controls.Add(cancel);layout.Controls.Add(range,0,2);
        summary.Text="비가동명: 고장 · 점검 · 교체 · 수리  |  누적 비가동 시간이 긴 순서";summary.Dock=DockStyle.Fill;summary.ForeColor=Color.FromArgb(71,85,105);summary.TextAlign=ContentAlignment.MiddleLeft;layout.Controls.Add(summary,0,3);
        tabs.Dock=DockStyle.Fill;tabs.Controls.Add(resultTab);tabs.Controls.Add(siteTab);web.Dock=DockStyle.Fill;siteTab.Controls.Add(web);
        grid.Dock=DockStyle.Fill;grid.ReadOnly=true;grid.AllowUserToAddRows=false;grid.AllowUserToDeleteRows=false;grid.RowHeadersVisible=false;grid.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;grid.BackgroundColor=Color.White;grid.BorderStyle=BorderStyle.None;grid.SelectionMode=DataGridViewSelectionMode.FullRowSelect;grid.MultiSelect=false;grid.AllowUserToResizeRows=false;grid.RowTemplate.Height=43;grid.EnableHeadersVisualStyles=false;grid.ColumnHeadersDefaultCellStyle.BackColor=Color.FromArgb(29,49,78);grid.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;grid.ColumnHeadersHeight=44;grid.ColumnHeadersHeightSizeMode=DataGridViewColumnHeadersHeightSizeMode.DisableResizing;grid.AlternatingRowsDefaultCellStyle.BackColor=Color.FromArgb(244,247,251);
        grid.Columns.Add("rank","순위");grid.Columns.Add("workcenter","워크센터명");grid.Columns.Add("count","비가동 횟수");grid.Columns.Add("time","총 비가동시간");
        grid.Columns[0].FillWeight=12;grid.Columns[1].FillWeight=52;grid.Columns[2].FillWeight=18;grid.Columns[3].FillWeight=44;foreach(DataGridViewColumn c in grid.Columns)c.SortMode=DataGridViewColumnSortMode.NotSortable;
        var causeColumn=new DataGridViewButtonColumn{Name="cause",HeaderText="비가동 원인",UseColumnTextForButtonValue=false,FillWeight=70,MinimumWidth=230,SortMode=DataGridViewColumnSortMode.NotSortable};causeColumn.DefaultCellStyle.WrapMode=DataGridViewTriState.True;grid.Columns.Add(causeColumn);grid.RowTemplate.Height=58;
        grid.CellContentClick+=(s,e)=>{if(e.RowIndex>=0&&e.ColumnIndex==grid.Columns["cause"].Index)OpenDetails(e.RowIndex);};
        grid.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Enter&&grid.CurrentCell!=null&&grid.CurrentCell.ColumnIndex==grid.Columns["cause"].Index){e.Handled=true;e.SuppressKeyPress=true;OpenDetails(grid.CurrentCell.RowIndex);}};
        resultTab.Controls.Add(grid);layout.Controls.Add(tabs,0,4);
        var footer=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=3};footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,120));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,140));status.Text="브라우저 준비 중…";status.Dock=DockStyle.Fill;status.TextAlign=ContentAlignment.MiddleLeft;progress.Dock=DockStyle.Fill;progress.Visible=false;export.Text="결과 CSV 저장";export.Dock=DockStyle.Fill;export.Enabled=false;export.Click+=(s,e)=>Export();footer.Controls.Add(status,0,0);footer.Controls.Add(progress,1,0);footer.Controls.Add(export,2,0);layout.Controls.Add(footer,0,5);
        Shown+=async(s,e)=>{
#if QA
            if(args.Contains("--qa-demo")){var day=new DateTime(2026,1,26);Publish(CauseTests.Demo(),day,day);SetStatus("화면 검증용 예시 데이터 · 실제 조회 결과가 아닙니다.");return;}
#endif
            await Initialize();};FormClosed+=(s,e)=>{if(cts!=null)cts.Cancel();web.Dispose();
#if !QA
        try{Directory.Delete(profile,true);}catch{}
#endif
        };
    }
    Label Lab(string text,int width) { return new Label{Text=text,Width=width,Height=34,TextAlign=ContentAlignment.MiddleLeft,Margin=new Padding(3,0,3,0)}; }
    void DateStyle(DateTimePicker p){p.Format=DateTimePickerFormat.Custom;p.CustomFormat="yyyy-MM-dd";p.Width=140;p.Height=34;}
    void StyleButton(Button b,string text,int width){b.Text=text;b.Width=width;b.Height=35;b.FlatStyle=FlatStyle.Flat;b.BackColor=Color.FromArgb(31,99,200);b.ForeColor=Color.White;b.Margin=new Padding(12,0,3,0);}
    void SetStatus(string text){status.Text=text;}
    void SetBusy(bool value){busy=value;login.Enabled=ready&&!value;query.Enabled=ready&&!value;cancel.Enabled=value;user.Enabled=password.Enabled=from.Enabled=to.Enabled=!value;progress.Visible=value;progress.Style=ProgressBarStyle.Marquee;export.Enabled=!value&&rankings!=null&&rankings.Count>0;}
    async Task Initialize(){try{
        Directory.CreateDirectory(profile);
        var env=await CoreWebView2Environment.CreateAsync(null,profile);await web.EnsureCoreWebView2Async(env);
        web.CoreWebView2.Settings.IsPasswordAutosaveEnabled=false;web.CoreWebView2.Settings.IsGeneralAutofillEnabled=false;
        web.CoreWebView2.NewWindowRequested+=(s,e)=>{e.Handled=true;};
        web.CoreWebView2.PermissionRequested+=(s,e)=>{e.State=CoreWebView2PermissionState.Deny;};
        web.CoreWebView2.ScriptDialogOpening+=(s,e)=>{siteAlert=e.Message;if(e.Kind==CoreWebView2ScriptDialogKind.Alert)e.Accept();};
        web.CoreWebView2.NavigationStarting+=(s,e)=>{Uri uri;if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)||uri.Scheme!="http"||uri.Host!="58.72.235.17"||uri.Port!=8300){e.Cancel=true;SetStatus("대상 사이트 외부 이동을 차단했습니다.");}};
        web.CoreWebView2.Navigate("http://58.72.235.17:8300/");
        cts=new CancellationTokenSource();await WaitFor(async()=>{var st=await State();return Bool(st,"login")||Bool(st,"home");},45,cts.Token);
        ready=true;login.Enabled=true;SetStatus("아이디와 비밀번호를 입력해 로그인해 주세요.");
#if QA
        if(args.Contains("--inspect")) {tabs.SelectedTab=siteTab;}
        if(Bool(await State(),"home")){await OpenPage(cts.Token);SetStatus("로그인 완료 · 기간을 선택하고 조회해 주세요.");}
        if(args.Contains("--qa-auto")) {from.Value=new DateTime(2026,1,26);to.Value=new DateTime(2026,1,26);await Query();}
#endif
    }catch(Exception ex){ready=false;login.Enabled=query.Enabled=false;ShowError("사이트 준비 실패",ex);}}
    async Task<object> Js(string body){
        string script=adapter;
#if QA
        string local=Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"..","automation.js");if(File.Exists(local))script=File.ReadAllText(local,Encoding.UTF8);
#endif
        string result=await web.CoreWebView2.ExecuteScriptAsync("(()=>{try{"+script+"\nreturn {ok:true,value:(()=>{"+body+"})()};}catch(e){return {ok:false,error:String(e.message||e)}}})()");var r=json.Deserialize<Dictionary<string,object>>(result);if(r==null||!Bool(r,"ok"))throw new InvalidOperationException(r==null?"사이트 응답이 없습니다.":Convert.ToString(r["error"]));return r.ContainsKey("value")?r["value"]:null;}
    async Task<Dictionary<string,object>> State(){return (Dictionary<string,object>)await Js("return siteState();");}
    static bool Bool(Dictionary<string,object> d,string k){return d.ContainsKey(k)&&d[k] is bool&&(bool)d[k];}
    async Task WaitFor(Func<Task<bool>> fn,int seconds,CancellationToken token){var end=DateTime.UtcNow.AddSeconds(seconds);while(DateTime.UtcNow<end){token.ThrowIfCancellationRequested();try{if(await fn())return;}catch(InvalidOperationException){ }await Task.Delay(350,token);}throw new TimeoutException("사이트 응답 대기 시간이 초과되었습니다. 사이트 확인 탭에서 로그인 상태와 안내 메시지를 확인해 주세요.");}
    async Task Login(){if(!ready||busy)return;if(string.IsNullOrWhiteSpace(user.Text)||password.Text.Length==0){MessageBox.Show("아이디와 비밀번호를 입력해 주세요.");return;}SetBusy(true);cts=new CancellationTokenSource();siteAlert=null;try{
        var st=await State();if(Bool(st,"login")){string id=user.Text.Trim(),pw=password.Text;SetStatus("사이트 로그인 중…");await Js("return loginSite("+json.Serialize(id)+","+json.Serialize(pw)+");");password.Clear();}
        await WaitFor(async()=>{if(!string.IsNullOrEmpty(siteAlert))throw new ApplicationException(siteAlert);return Bool(await State(),"home");},45,cts.Token);
        await OpenPage(cts.Token);SetStatus("로그인 완료 · 기간을 선택하고 조회해 주세요.");
    }catch(Exception ex){ShowError("로그인 실패",ex);tabs.SelectedTab=siteTab;}finally{SetBusy(false);}}
    async Task ManualLogin(){if(!ready||busy)return;SetBusy(true);cts=new CancellationTokenSource();try{SetStatus("사이트 확인 탭에서 직접 로그인해 주세요. 로그인 후 자동으로 연결합니다.");await WaitFor(async()=>Bool(await State(),"home"),180,cts.Token);await OpenPage(cts.Token);SetStatus("로그인 완료 · 기간을 선택하고 조회해 주세요.");tabs.SelectedTab=resultTab;}catch(Exception ex){ShowError("로그인 연결 실패",ex);}finally{SetBusy(false);}}
    async Task OpenPage(CancellationToken token){await Js("return openWorkPage();");await WaitFor(async()=>Bool(await State(),"ready"),45,token);}
    void OpenDetails(int row){if(busy||rankings==null||row<0||row>=rankings.Count)return;CenterDetails details;if(!centerDetails.TryGetValue(rankings[row].Name,out details))return;using(var dialog=new CauseDetailsForm(details,resultFrom,resultTo))dialog.ShowDialog(this);}
    void ClearResults(){rankings=null;centerDetails.Clear();grid.Rows.Clear();export.Enabled=false;}
    internal static string CausePreview(string text){text=CauseAnalysis.Normalize(text);var info=new StringInfo(text);return info.LengthInTextElements>16?info.SubstringByTextElements(0,16)+"…":text;}
    internal void VerifyResultLifecycle(Action<bool,string> check){var day=new DateTime(2026,1,26);Publish(CauseTests.Demo(),day,day);check(centerDetails.Count==2&&grid.Rows.Count==2,"조회별 상세 자료 연결");ClearResults();check(rankings==null&&centerDetails.Count==0&&grid.Rows.Count==0&&!export.Enabled,"새 조회·실패 때 이전 결과와 상세 자료 제거");}
    void Publish(List<DowntimeRow> rows,DateTime begin,DateTime finish){
        var result=Analysis.Calculate(rows,begin,finish);var details=CauseAnalysis.Build(rows);CauseAnalysis.Validate(result,details);
        rankings=result;centerDetails=details;resultFrom=begin;resultTo=finish;grid.Rows.Clear();
        foreach(var r in result){string cause=details[r.Name].Representative;int index=grid.Rows.Add(grid.Rows.Count+1,r.Name,r.Count.ToString("N0")+"회",Analysis.FormatHours(r.Hours),CausePreview(cause)+"\n비가동 확인");grid.Rows[index].Cells["cause"].ToolTipText=cause+"\n비가동 확인: 원인별 요약과 전체 대상 기록 열기";}
        summary.Text=string.Format("{0:yyyy-MM-dd} ~ {1:yyyy-MM-dd} · 당진공장 · 전체 {2:N0}건 / 키워드 일치 {3:N0}건 · {4:N0}개 워크센터",begin,finish,rows.Count,result.Sum(x=>x.Count),result.Count);
        tabs.SelectedTab=resultTab;export.Enabled=result.Count>0;SetStatus(result.Count==0?"조회 완료 · 조건에 맞는 비가동 기록이 없습니다.":"분석 완료 · 총 "+Analysis.FormatHours(result.Sum(x=>x.Hours)));
    }
    async Task Query(){if(busy)return;if(from.Value.Date>to.Value.Date){MessageBox.Show("시작일은 종료일보다 늦을 수 없습니다.");return;}SetBusy(true);cts=new CancellationTokenSource();ClearResults();summary.Text="선택 기간 조회 중…";siteAlert=null;
        web.Enabled=false;
        try{
            if(!Bool(await State(),"home"))throw new ApplicationException("로그인이 필요합니다. 먼저 로그인해 주세요.");
            await OpenPage(cts.Token);var begin=from.Value.Date;var finish=to.Value.Date;
            var rows=new List<DowntimeRow>();
            foreach(var interval in Analysis.Segments(begin,finish)){
                var segment=interval.Item1;var segmentEnd=interval.Item2;
                summary.Text=string.Format("기간 조회: {0:yyyy-MM-dd} ~ {1:yyyy-MM-dd} · 누적 {2:N0}건",segment,segmentEnd,rows.Count);
                rows.AddRange(await FetchRange(segment,segmentEnd,cts.Token));
            }
            int total=rows.Count;
            Publish(rows,begin,finish);
#if QA
            if(args.Contains("--inspect"))File.WriteAllText(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"cause-analysis-inspect.json"),json.Serialize(new {rows=rows,rankings=rankings,from=begin.ToString("yyyy-MM-dd"),to=finish.ToString("yyyy-MM-dd")}),Encoding.UTF8);
#endif
        }catch(OperationCanceledException){ClearResults();summary.Text="조회가 중단되었습니다. 결과를 다시 조회해 주세요.";SetStatus("중단됨");}
        catch(Exception ex){ClearResults();summary.Text="조회 또는 분석에 실패했습니다. 결과를 표시하지 않습니다.";ShowError("조회 실패",ex);}
        finally{web.Enabled=true;SetBusy(false);}
    }
    async Task<List<DowntimeRow>> FetchRange(DateTime begin,DateTime finish,CancellationToken token){
            token.ThrowIfCancellationRequested();
            SetStatus("당진공장 기간 설정 중…");await Js("return prepareQuery("+json.Serialize(begin.ToString("yyyy-MM-dd"))+","+json.Serialize(finish.ToString("yyyy-MM-dd"))+");");
            SetStatus("사이트에서 비가동 기록 조회 중…");await Js("return clickQuery();");
            await Task.Delay(500,token);
            await WaitFor(async()=>{var state=(Dictionary<string,object>)await Js("return queryState();");if(!string.IsNullOrEmpty(siteAlert))throw new ApplicationException("사이트 안내: "+siteAlert);if(Bool(state,"lost"))throw new ApplicationException("조회 세션이 종료되었습니다.");if(Bool(state,"blocked"))throw new ApplicationException("사이트에 조회 제한 안내가 있습니다. 기간을 줄여 다시 조회해 주세요.");var errors=state["errors"] as object[];if(errors!=null&&errors.Length>0)throw new ApplicationException("조회 통신이 실패했습니다. 결과를 표시하지 않습니다.");if(Bool(state,"queryFinished")&&(!Bool(state,"hasResponse")||!string.IsNullOrEmpty(Convert.ToString(state["methodError"]))))throw new ApplicationException("사이트 조회 처리가 정상 완료되지 않았습니다. 사이트 확인 탭의 안내를 확인해 주세요.");return Bool(state,"queryFinished")&&Bool(state,"hasResponse")&&Convert.ToInt32(state["started"])>0&&Convert.ToInt32(state["pending"])==0&&Convert.ToInt32(state["finished"])>0;},120,token);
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
    void Export(){if(rankings==null)return;using(var dlg=new SaveFileDialog{Filter="CSV 파일|*.csv",FileName="우신공업_비가동_"+resultFrom.ToString("yyyyMMdd")+"_"+resultTo.ToString("yyyyMMdd")+".csv"}){if(dlg.ShowDialog()!=DialogResult.OK)return;try{var s=new StringBuilder("순위,워크센터명,비가동횟수,총비가동시간(시간),비가동 원인\r\n");for(int i=0;i<rankings.Count;i++){var r=rankings[i];s.AppendFormat(CultureInfo.InvariantCulture,"{0},{1},{2},{3},{4}\r\n",i+1,CsvText(r.Name),r.Count,r.Hours,CsvText(centerDetails[r.Name].Representative));}File.WriteAllText(dlg.FileName,s.ToString(),new UTF8Encoding(true));SetStatus("결과 CSV를 저장했습니다.");}catch(Exception ex){ShowError("저장 실패",ex);}}}
}

static class Tests {
    public static void Run(string path){var lines=new List<string>();Action<bool,string> check=(ok,name)=>{if(!ok)throw new Exception("실패: "+name);lines.Add("PASS "+name);};
        try{var d=new DateTime(2026,1,26);Func<string,string,string,DowntimeRow> row=(wc,reason,h)=>new DowntimeRow{workCenter=wc,reason=reason,duration=h,date="2026-01-26"};
            var rows=new List<DowntimeRow>{row("A","고장 수리 교체","1.5"),row("A","점검","0.5"),row("B","설비고장수리","3"),row("C","LOT 교환","999"),row("D","로보트 티칭","99")};var ranking=Analysis.Calculate(rows,d,d);
            check(ranking.Count==2,"키워드 필터 / 비가동명만 검색");check(ranking[0].Name=="B"&&ranking[0].Hours==3,"누적 시간 내림차순");check(ranking[1].Count==2&&ranking[1].Hours==2,"복수 키워드 기록 한 번 집계");check(Analysis.ParseHours("1,234.50")==1234.5m,"소수 시간 파싱");check(Analysis.Calculate(new List<DowntimeRow>(),d,d).Count==0,"결과 없음");
            bool failed=false;try{Analysis.Calculate(new List<DowntimeRow>{row("A","고장","오류")},d,d);}catch(InvalidDataException){failed=true;}check(failed,"잘못된 시간은 실패 처리");failed=false;try{Analysis.Calculate(rows,d.AddDays(1),d.AddDays(2));}catch(InvalidDataException){failed=true;}check(failed,"기간 외 기록 거부");
            failed=false;try{Analysis.ParseHours("-1");}catch(InvalidDataException){failed=true;}check(failed,"음수 시간 거부");
            var duplicateA=row("A","고장","1");duplicateA.recordId="1";duplicateA.bizUnit="2";var duplicateB=row("A","수리","1");duplicateB.recordId="1";duplicateB.bizUnit="2";
            failed=false;try{Analysis.Calculate(new List<DowntimeRow>{duplicateA,duplicateB},d,d);}catch(InvalidDataException){failed=true;}check(failed,"중복 기록번호 거부");
            duplicateB.recordId="2";duplicateB.bizUnit="3";failed=false;try{Analysis.Calculate(new List<DowntimeRow>{duplicateB},d,d);}catch(InvalidDataException){failed=true;}check(failed,"당진공장 이외 기록 거부");
            var intervals=Analysis.Segments(new DateTime(2024,1,31),new DateTime(2024,3,1)).ToList();check(intervals.Count==3&&intervals[1].Item2.Day==29,"윤년 월 구간");
            check(intervals.SelectMany(x=>Enumerable.Range(0,(x.Item2-x.Item1).Days+1).Select(i=>x.Item1.AddDays(i))).Distinct().Count()==31,"구간 경계 누락·중복 없음");
            check(Analysis.Segments(d,d).Single().Item1==d,"하루 조회 구간");
            CauseTests.Run(check);
            check(MainForm.CausePreview(new string('가',80)).Length==17,"긴 원인 미리보기와 확인 버튼 공간 확보");
            check(MainForm.CsvText("=1+1")=="\"'=1+1\""&&MainForm.CsvText("가,\"나\"")=="\"가,\"\"나\"\"\"","CSV 원인 문자열 인용·수식 처리");
            using(var view=new MainForm(new string[0]))view.VerifyResultLifecycle(check);
            lines.Add("ALL TESTS PASSED");
        }catch(Exception e){lines.Add(e.ToString());Environment.ExitCode=1;}File.WriteAllLines(path,lines,Encoding.UTF8);
    }
}

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program {
    internal const string Title="비가동 원인 분석 프로그램";
    [STAThread] static void Main(string[] args){Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);try{
        if(args.Length>0&&args[0]=="--self-test"){Tests.Run(args.Length>1?args[1]:"test-results.txt",args.Length>2?args[2]:null);return;}
#if QA
        if(args.Length>2&&args[0]=="--verify-file"){Verification.Run(args[1],args[2]);return;}
#endif
        Application.Run(new MainForm(args));
    }catch(Exception ex){Environment.ExitCode=1;MessageBox.Show(ex.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Error);}}
}
class DowntimeRow {
    public int row {get;set;}public string recordId {get;set;}public string bizUnit {get;set;}public string workCenter {get;set;}public string reason {get;set;}public string date {get;set;}
    public string duration {get;set;}public string durationText {get;set;}public string start {get;set;}public string end {get;set;}public string remark {get;set;}
}
class Ranking {public string Name;public int Count;public decimal Hours;}
static class Analysis {
    internal static readonly string[] Keywords={"고장","수리"};
    internal static bool Match(DowntimeRow r){return Keywords.Any(k=>(r.reason??"").Contains(k));}
    internal static DateTime RowDate(DowntimeRow r){DateTime d;if(!DateTime.TryParseExact(r.date,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out d))throw new InvalidDataException("잘못된 비가동일자입니다: "+r.date);return d;}
    internal static decimal ParseHours(string text){decimal n;if(!decimal.TryParse((text??"").Trim().Replace(",",""),NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out n)||n<0)throw new InvalidDataException("잘못된 비가동시간입니다: "+text);return n;}
    internal static List<Ranking> Calculate(List<DowntimeRow> rows,DateTime from,DateTime to){
        var ids=new HashSet<string>(StringComparer.Ordinal);foreach(var r in rows){if(r.bizUnit!=null&&r.bizUnit!="2")throw new InvalidDataException("당진공장 이외의 기록입니다.");if(r.recordId!=null&&(r.recordId.Length==0||!ids.Add(r.recordId)))throw new InvalidDataException("누락되거나 중복된 기록번호입니다.");if(string.IsNullOrWhiteSpace(r.workCenter))throw new InvalidDataException("워크센터명이 없습니다.");var date=RowDate(r);if(date<from.Date||date>to.Date)throw new InvalidDataException("선택 기간 밖의 기록입니다.");}
        return rows.Where(Match).GroupBy(r=>r.workCenter.Trim(),StringComparer.Ordinal).Select(g=>new Ranking{Name=g.Key,Count=g.Count(),Hours=g.Sum(r=>ParseHours(r.duration))}).OrderByDescending(r=>r.Hours).ThenByDescending(r=>r.Count).ThenBy(r=>r.Name,StringComparer.Ordinal).ToList();
    }
    internal static string FormatHours(decimal h){long minutes=(long)Math.Round(h*60,0,MidpointRounding.AwayFromZero);return string.Format(CultureInfo.InvariantCulture,"{0:N2} 시간 (약 {1}시간 {2:00}분)",h,minutes/60,minutes%60);}
}

sealed class MainForm:Form {
    readonly Button shortButton=new Button(),annualButton=new Button(),cancel=new Button(),export=new Button(),pickFile=new Button();
    readonly Panel upload=new Panel();readonly Label uploadTitle=new Label(),uploadHint=new Label();readonly RowStyle uploadRow=new RowStyle(SizeType.Absolute,0);InputMode? uploadMode;
    readonly ComboBox choices=new ComboBox();readonly Label fileLabel=new Label(),summary=new Label(),status=new Label(),modeLabel=new Label();readonly ProgressBar progress=new ProgressBar();readonly DataGridView grid=new DataGridView();readonly ToolTip tips=new ToolTip();
    InputData input;InputMode mode;bool changing,busy;CancellationTokenSource cts;List<Ranking> rankings;Dictionary<string,CenterDetails> details=new Dictionary<string,CenterDetails>(StringComparer.Ordinal);PeriodChoice selected;readonly string[] args;
    public MainForm(string[] launchArgs){
        args=launchArgs;Text=Program.Title;Width=1180;Height=830;MinimumSize=new Size(1000,680);StartPosition=FormStartPosition.CenterScreen;Font=new Font("맑은 고딕",10);BackColor=Color.FromArgb(243,246,250);
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=8,Padding=new Padding(24)};Controls.Add(root);
        foreach(int h in new[]{74,65})root.RowStyles.Add(new RowStyle(SizeType.Absolute,h));root.RowStyles.Add(uploadRow);foreach(int h in new[]{62,48,58})root.RowStyles.Add(new RowStyle(SizeType.Absolute,h));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,44));
        root.Controls.Add(new Label{Text=Program.Title,Font=new Font("맑은 고딕",24,FontStyle.Bold),ForeColor=Color.FromArgb(22,38,65),Dock=DockStyle.Fill},0,0);
        var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,WrapContents=false};Style(shortButton,"어제 ~ 당월 비가동 조회",330);Style(annualButton,"재작년 ~ 올해 비가동 조회",360);buttons.Controls.Add(shortButton);buttons.Controls.Add(annualButton);shortButton.Click+=(s,e)=>ShowUpload(InputMode.Short);annualButton.Click+=(s,e)=>ShowUpload(InputMode.Annual);root.Controls.Add(buttons,0,1);
        upload.Dock=DockStyle.Fill;upload.Visible=false;upload.BackColor=Color.FromArgb(232,241,255);upload.BorderStyle=BorderStyle.FixedSingle;upload.Padding=new Padding(14);upload.AccessibleName="엑셀 파일 첨부 영역";
        var uploadLayout=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=2};uploadLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));uploadLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,160));uploadLayout.RowStyles.Add(new RowStyle(SizeType.Absolute,30));uploadLayout.RowStyles.Add(new RowStyle(SizeType.Percent,100));uploadTitle.Dock=DockStyle.Fill;uploadTitle.Font=new Font(Font,FontStyle.Bold);uploadHint.Dock=DockStyle.Fill;uploadHint.Text="엑셀(.xlsx) 한 파일을 여기에 끌어놓으세요. 첨부하면 바로 분석합니다.";uploadHint.AutoEllipsis=true;pickFile.Text="파일 선택";pickFile.Dock=DockStyle.Fill;pickFile.AccessibleName="분석할 엑셀 파일 선택";pickFile.Click+=async(s,e)=>{if(uploadMode.HasValue)await Pick(uploadMode.Value);};uploadLayout.Controls.Add(uploadTitle,0,0);uploadLayout.Controls.Add(uploadHint,0,1);uploadLayout.Controls.Add(pickFile,1,0);uploadLayout.SetRowSpan(pickFile,2);upload.Controls.Add(uploadLayout);root.Controls.Add(upload,0,2);ConnectDrop(upload);
        fileLabel.Text="조회 버튼을 눌러 ERP에서 내려받은 엑셀(.xlsx) 파일 한 개를 선택해 주세요.\n당진공장 · 비가동명에 ‘고장’ 또는 ‘수리’ 포함 · 누적 고장시간순";fileLabel.Dock=DockStyle.Fill;fileLabel.AutoEllipsis=true;fileLabel.ForeColor=Color.FromArgb(71,85,105);root.Controls.Add(fileLabel,0,3);
        var filter=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,BackColor=Color.White};filter.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,130));filter.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));modeLabel.Text="조회 기간";modeLabel.Dock=DockStyle.Fill;modeLabel.TextAlign=ContentAlignment.MiddleLeft;choices.Dock=DockStyle.Fill;choices.DropDownStyle=ComboBoxStyle.DropDownList;choices.Enabled=false;choices.SelectedIndexChanged+=(s,e)=>Analyze();filter.Controls.Add(modeLabel,0,0);filter.Controls.Add(choices,1,0);root.Controls.Add(filter,0,4);
        summary.Text="분석 결과가 여기에 표시됩니다.";summary.Dock=DockStyle.Fill;summary.TextAlign=ContentAlignment.MiddleLeft;summary.AutoEllipsis=true;root.Controls.Add(summary,0,5);
        grid.Dock=DockStyle.Fill;grid.ReadOnly=true;grid.AllowUserToAddRows=false;grid.AllowUserToDeleteRows=false;grid.AllowUserToResizeRows=false;grid.RowHeadersVisible=false;grid.BackgroundColor=Color.White;grid.BorderStyle=BorderStyle.None;grid.MultiSelect=false;grid.SelectionMode=DataGridViewSelectionMode.FullRowSelect;grid.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;grid.EnableHeadersVisualStyles=false;grid.ColumnHeadersHeight=44;grid.ColumnHeadersHeightSizeMode=DataGridViewColumnHeadersHeightSizeMode.DisableResizing;grid.ColumnHeadersDefaultCellStyle.BackColor=Color.FromArgb(29,49,78);grid.ColumnHeadersDefaultCellStyle.ForeColor=Color.White;grid.AlternatingRowsDefaultCellStyle.BackColor=Color.FromArgb(244,247,251);grid.RowTemplate.Height=58;
        grid.Columns.Add("rank","순위");grid.Columns.Add("center","워크센터 (라인)");grid.Columns.Add("count","고장·수리 횟수");grid.Columns.Add("hours","누적 고장시간");grid.Columns.Add(new DataGridViewButtonColumn{Name="cause",HeaderText="비가동 원인",UseColumnTextForButtonValue=false,MinimumWidth=230});
        float[] weights={10,44,19,39,52};for(int i=0;i<5;i++){grid.Columns[i].FillWeight=weights[i];grid.Columns[i].SortMode=DataGridViewColumnSortMode.NotSortable;}grid.Columns[4].DefaultCellStyle.WrapMode=DataGridViewTriState.True;
        grid.CellContentClick+=(s,e)=>{if(e.RowIndex>=0&&e.ColumnIndex==4)OpenDetails(e.RowIndex);};grid.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Enter&&grid.CurrentCell!=null&&grid.CurrentCell.ColumnIndex==4){e.Handled=true;e.SuppressKeyPress=true;OpenDetails(grid.CurrentCell.RowIndex);}};root.Controls.Add(grid,0,6);
        var footer=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=4};footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,100));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,75));footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,150));status.Text="엑셀 파일을 선택해 주세요. ERP 접속은 필요하지 않습니다.";status.Dock=DockStyle.Fill;status.TextAlign=ContentAlignment.MiddleLeft;status.AutoEllipsis=true;progress.Dock=DockStyle.Fill;progress.Visible=false;progress.Style=ProgressBarStyle.Marquee;cancel.Text="중단";cancel.Dock=DockStyle.Fill;cancel.Enabled=false;cancel.Click+=(s,e)=>{if(cts!=null)cts.Cancel();};export.Text="결과 CSV 저장";export.Dock=DockStyle.Fill;export.Enabled=false;export.Click+=(s,e)=>Export();footer.Controls.Add(status,0,0);footer.Controls.Add(progress,1,0);footer.Controls.Add(cancel,2,0);footer.Controls.Add(export,3,0);root.Controls.Add(footer,0,7);
        FormClosing+=(s,e)=>{if(cts!=null)cts.Cancel();};
#if QA
        Shown+=async(s,e)=>{if(args.Length>1&&(args[0]=="--qa-load"||args[0]=="--qa-load-annual"))await LoadFile(args[1],args[0]=="--qa-load-annual"?InputMode.Annual:InputMode.Short);};
#endif
    }
    static void Style(Button b,string text,int width){b.Text=text;b.Width=width;b.Height=46;b.FlatStyle=FlatStyle.Flat;b.BackColor=Color.FromArgb(31,99,200);b.ForeColor=Color.White;b.Margin=new Padding(0,0,16,0);}
    void Status(string text){status.Text=text;tips.SetToolTip(status,text);}
    void ClearResults(){rankings=null;details.Clear();selected=null;grid.Rows.Clear();export.Enabled=false;}
    void ResetFile(){ClearResults();input=null;changing=true;choices.Items.Clear();choices.Enabled=false;changing=false;}
    void ShowUpload(InputMode picked){if(busy)return;if(uploadMode.HasValue&&uploadMode.Value!=picked){ResetFile();fileLabel.Text="새 조회 방식에 사용할 엑셀 파일을 첨부해 주세요.";summary.Text="파일을 첨부하면 분석을 시작합니다.";}uploadMode=picked;uploadTitle.Text=(picked==InputMode.Short?"어제 ~ 당월":"재작년 ~ 올해")+" 조회용 엑셀 첨부";uploadRow.Height=112;upload.Visible=true;Status("엑셀 파일을 끌어놓거나 ‘파일 선택’을 눌러 주세요.");}
    void ConnectDrop(Control control){control.AllowDrop=true;control.DragEnter+=(s,e)=>{e.Effect=DragDropEffects.None;if(busy||!uploadMode.HasValue)return;try{AttachmentPath(e.Data);e.Effect=(e.AllowedEffect&DragDropEffects.Copy)!=0?DragDropEffects.Copy:DragDropEffects.None;}catch(InvalidDataException){}};control.DragDrop+=async(s,e)=>{if(busy||!uploadMode.HasValue)return;await Attach(e.Data);};foreach(Control child in control.Controls)ConnectDrop(child);}
    internal static string AttachmentPath(IDataObject data){var paths=data!=null&&data.GetDataPresent(DataFormats.FileDrop)?data.GetData(DataFormats.FileDrop) as string[]:null;if(paths==null||paths.Length!=1)throw new InvalidDataException("엑셀(.xlsx) 파일을 한 개씩 첨부해 주세요.");string path=paths[0];if(Directory.Exists(path)||!string.Equals(Path.GetExtension(path),".xlsx",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("엑셀(.xlsx) 파일만 첨부할 수 있습니다. 폴더는 지원하지 않습니다.");if(!File.Exists(path))throw new InvalidDataException("파일을 찾을 수 없습니다. 파일 위치를 확인해 주세요.");return path;}
    async Task Attach(IDataObject data){if(busy||!uploadMode.HasValue)return;string path;try{path=AttachmentPath(data);}catch(InvalidDataException ex){ResetFile();fileLabel.Text="첨부 파일을 확인해 주세요.";summary.Text="파일을 분석하지 못했습니다. 이전 결과는 지웠습니다.";Status(ex.Message);MessageBox.Show(this,ex.Message,"파일 확인",MessageBoxButtons.OK,MessageBoxIcon.Warning);return;}await LoadFile(path,uploadMode.Value);}
    void Busy(bool value){busy=value;shortButton.Enabled=annualButton.Enabled=pickFile.Enabled=!value;choices.Enabled=!value&&input!=null;cancel.Enabled=value;progress.Visible=value;export.Enabled=!value&&rankings!=null&&rankings.Count>0;}
    async Task Pick(InputMode picked){if(busy)return;using(var dialog=new OpenFileDialog{Title=picked==InputMode.Short?"어제 ~ 당월 조회용 엑셀 선택":"재작년 ~ 올해 조회용 엑셀 선택",Filter="ERP 엑셀 파일 (*.xlsx)|*.xlsx",Multiselect=false,CheckFileExists=true}){if(dialog.ShowDialog(this)!=DialogResult.OK)return;await LoadFile(dialog.FileName,picked);}}
    internal async Task LoadFile(string path,InputMode picked){
        if(busy)return;ShowUpload(picked);ResetFile();mode=picked;Busy(true);cts=new CancellationTokenSource();fileLabel.Text="선택 파일: "+Path.GetFileName(path);summary.Text="엑셀 구조와 자료를 확인하고 있습니다…";Status("엑셀을 읽는 중…");
        try{
            var data=await Task.Run(()=>XlsxInput.Read(path,cts.Token));cts.Token.ThrowIfCancellationRequested();if(picked==InputMode.Annual)Periods.ValidateAnnual(data);input=data;
            fileLabel.Text=string.Format("파일: {0}\n자료 기간: {1:yyyy-MM-dd} ~ {2:yyyy-MM-dd} · 당진공장 {3:N0}건{4}",Path.GetFileName(path),data.FirstDate,data.LastDate,data.Rows.Count,data.OtherBusinessCount>0?" · 다른 사업단위 제외 "+data.OtherBusinessCount.ToString("N0")+"건":"");tips.SetToolTip(fileLabel,path+"\n시트: "+data.Sheet);
            modeLabel.Text=picked==InputMode.Short?"어제 / 당월":"연도별 조회";changing=true;choices.Items.Clear();foreach(var period in picked==InputMode.Short?Periods.Short(Periods.KoreaToday()):Periods.Annual(data.LatestYear))choices.Items.Add(period);choices.SelectedIndex=picked==InputMode.Short?0:5;changing=false;
        }catch(OperationCanceledException){ResetFile();summary.Text="파일 읽기를 중단했습니다.";Status("중단됨 · 다른 파일을 선택할 수 있습니다.");}
        catch(Exception ex){ResetFile();summary.Text="파일을 분석하지 못했습니다. 이전 결과는 지웠습니다.";Status("파일 오류 · "+ex.Message);MessageBox.Show(this,ex.Message,"파일 확인",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        finally{changing=false;if(!IsDisposed){Busy(false);if(input!=null)Analyze();}}
    }
    void Analyze(){if(changing||busy||input==null||choices.SelectedIndex<0)return;ClearResults();try{
        int index=choices.SelectedIndex;var period=mode==InputMode.Short?Periods.Short(Periods.KoreaToday())[index]:Periods.Annual(input.LatestYear)[index];
        if(mode==InputMode.Short&&choices.Items[index].ToString()!=period.ToString()){changing=true;choices.Items.Clear();foreach(var p in Periods.Short(Periods.KoreaToday()))choices.Items.Add(p);choices.SelectedIndex=index;changing=false;}
        var rows=Periods.Select(input,period);Publish(rows,period);
    }catch(Exception ex){ClearResults();summary.Text="분석에 실패했습니다. 부분 결과를 표시하지 않습니다.";Status("분석 오류 · "+ex.Message);MessageBox.Show(this,ex.Message,"분석 확인",MessageBoxButtons.OK,MessageBoxIcon.Warning);}}
    void Publish(List<DowntimeRow> rows,PeriodChoice period){
        var result=Analysis.Calculate(rows,period.From,period.To);var grouped=CauseAnalysis.Build(rows);CauseAnalysis.Validate(result,grouped);rankings=result;details=grouped;selected=period;
        foreach(var r in result){string cause=details[r.Name].Representative;int n=grid.Rows.Add(grid.Rows.Count+1,r.Name,r.Count.ToString("N0")+"회",Analysis.FormatHours(r.Hours),CausePreview(cause)+"\n비가동 확인");grid.Rows[n].Cells[4].ToolTipText=cause+"\n원인별 요약과 전체 대상 기록 확인";}
        summary.Text=string.Format("{0}\n{1:yyyy-MM-dd} ~ {2:yyyy-MM-dd} · 선택 기간 기록 {3:N0}건 / 고장·수리 {4:N0}건 · {5:N0}개 워크센터",period.Name,period.From,period.To,rows.Count,result.Sum(r=>r.Count),result.Count);
        if(rows.Count==0)Status("해당 기간 기록 없음 · 파일에 이 기간의 자료가 있는지 확인해 주세요.");else if(result.Count==0)Status("선택 기간에 고장·수리 조건에 맞는 기록이 없습니다.");else Status("분석 완료 · 총 "+Analysis.FormatHours(result.Sum(r=>r.Hours)));
        export.Enabled=result.Count>0;
    }
    void OpenDetails(int index){if(busy||rankings==null||index<0||index>=rankings.Count||selected==null)return;using(var form=new CauseDetailsForm(details[rankings[index].Name],selected.From,selected.To))form.ShowDialog(this);}
    internal static string CausePreview(string text){text=CauseAnalysis.Normalize(text);var info=new StringInfo(text);return info.LengthInTextElements>16?info.SubstringByTextElements(0,16)+"…":text;}
    internal static string CsvText(string text){text=text??"";if(text.Length>0&&"=+-@\t\r\n".Contains(text[0]))text="'"+text;return "\""+text.Replace("\"","\"\"")+"\"";}
    internal static string Csv(List<Ranking> rows,Dictionary<string,CenterDetails> grouped){var s=new StringBuilder("순위,워크센터명,고장수리횟수,누적고장시간(시간),대표고장원인\r\n");for(int i=0;i<rows.Count;i++){var r=rows[i];s.AppendFormat(CultureInfo.InvariantCulture,"{0},{1},{2},{3},{4}\r\n",i+1,CsvText(r.Name),r.Count,r.Hours,CsvText(grouped[r.Name].Representative));}return s.ToString();}
    void Export(){if(rankings==null||selected==null)return;using(var dialog=new SaveFileDialog{Filter="CSV 파일|*.csv",FileName="비가동_원인분석_"+selected.From.ToString("yyyyMMdd")+"_"+selected.To.ToString("yyyyMMdd")+".csv"}){if(dialog.ShowDialog(this)!=DialogResult.OK)return;try{File.WriteAllText(dialog.FileName,Csv(rankings,details),new UTF8Encoding(true));Status("CSV 저장 완료");}catch(Exception ex){MessageBox.Show(this,ex.Message,"저장 실패",MessageBoxButtons.OK,MessageBoxIcon.Warning);}}}
    internal void VerifyResultLifecycle(Action<bool,string> check){var day=new DateTime(2026,1,26);Publish(CauseTests.Demo(),new PeriodChoice{Name="검사",From=day,To=day});check(details.Count==2&&grid.Rows.Count==2,"원인 상세 자료 연결");ResetFile();check(input==null&&rankings==null&&details.Count==0&&grid.Rows.Count==0&&choices.Items.Count==0&&!export.Enabled,"파일 변경·실패 시 이전 자료 제거");}
    internal void VerifyUploadFlow(string path,Action<bool,string> check){
        check(uploadRow.Height==0&&!uploadMode.HasValue,"조회 방식 선택 전 첨부 영역 숨김");ShowUpload(InputMode.Short);check(uploadRow.Height==112&&uploadMode==InputMode.Short&&uploadTitle.Text.Contains("어제"),"조회 버튼 선택 후 첨부 영역과 조회 방식 표시");
        check(upload.AllowDrop&&uploadHint.AllowDrop&&pickFile.AllowDrop,"첨부 영역의 안내문과 파일 선택 버튼에서도 끌어놓기 허용");var data=new DataObject(DataFormats.FileDrop,new[]{path});check(AttachmentPath(data)==path,"끌어놓은 엑셀 한 파일 경로 취득");
        var loading=Attach(data);check(busy&&!pickFile.Enabled&&!shortButton.Enabled&&!annualButton.Enabled,"첨부 즉시 분석하고 분석 중 중복 첨부 차단");var timer=System.Diagnostics.Stopwatch.StartNew();while(!loading.IsCompleted&&timer.ElapsedMilliseconds<30000){Application.DoEvents();Thread.Sleep(10);}if(!loading.IsCompleted)throw new Exception("첨부 분석 시간 초과");loading.GetAwaiter().GetResult();
        check(input!=null&&choices.Items.Count==2&&selected!=null&&rankings!=null&&!busy&&pickFile.Enabled,"첨부 완료 후 별도 조작 없이 단기 분석 결과 생성");ShowUpload(InputMode.Short);check(input!=null&&selected!=null,"같은 조회 방식 버튼은 기존 결과 유지");ShowUpload(InputMode.Annual);check(input==null&&rankings==null&&details.Count==0&&choices.Items.Count==0&&!export.Enabled&&uploadTitle.Text.Contains("재작년"),"조회 방식 변경 시 이전 분석과 상세 초기화");
        loading=Attach(data);timer.Restart();while(!loading.IsCompleted&&timer.ElapsedMilliseconds<30000){Application.DoEvents();Thread.Sleep(10);}if(!loading.IsCompleted)throw new Exception("연도별 첨부 분석 시간 초과");loading.GetAwaiter().GetResult();check(input!=null&&choices.Items.Count==6&&selected!=null&&selected.From.Year==2024&&rankings.Sum(r=>r.Hours)==6,"동일 첨부 경로에서 연도별 여섯 기간과 즉시 분석 유지");ResetFile();
    }
}

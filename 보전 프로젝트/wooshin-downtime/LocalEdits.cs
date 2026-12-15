using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;

enum OriginalChangeChoice { KeepLocal, UseLatestErp }
sealed class LocalEditConflict {
    internal DowntimeRow PreviousOriginal,LatestOriginal,Local;
}
// This class deliberately has no browser, network, file or serialization dependency.
// It owns only copies of ERP rows and is discarded when the process exits.
sealed class LocalEditSession {
    sealed class Edit {internal DowntimeRow Original,Value;}
    readonly Dictionary<string,Edit> changes=new Dictionary<string,Edit>(StringComparer.Ordinal);
    internal int Count {get{return changes.Count;}}
    internal static string Key(DowntimeRow r){if(r==null||string.IsNullOrWhiteSpace(r.recordId)||r.bizUnit!="2")throw new InvalidDataException("수정할 당진공장 기록번호를 확인할 수 없습니다.");return r.bizUnit+":"+r.recordId;}
    internal static DowntimeRow Copy(DowntimeRow r){return new DowntimeRow{row=r.row,recordId=r.recordId,bizUnit=r.bizUnit,workCenter=r.workCenter,reason=r.reason,date=r.date,duration=r.duration,durationText=r.durationText,start=r.start,end=r.end,remark=r.remark};}
    static bool SameValues(DowntimeRow a,DowntimeRow b){return (a.remark??"")== (b.remark??"")&&Analysis.ParseHours(a.duration)==Analysis.ParseHours(b.duration);}
    internal bool Has(DowntimeRow r){return changes.ContainsKey(Key(r));}
    internal LocalEditSession Fork(){var result=new LocalEditSession();foreach(var pair in changes)result.changes.Add(pair.Key,new Edit{Original=Copy(pair.Value.Original),Value=Copy(pair.Value.Value)});return result;}
    internal static decimal ParseEditedHours(string text){decimal value;if(!decimal.TryParse((text??"").Trim(),NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out value)||value<0)throw new InvalidDataException("비가동시간은 0 이상의 숫자로 입력해 주세요. 예: 1.5 (1시간 30분)");return value;}
    internal void Set(DowntimeRow original,string remark,decimal hours){if(hours<0)throw new InvalidDataException("비가동시간은 0 이상이어야 합니다.");string key=Key(original);var value=Copy(original);value.remark=remark??"";value.duration=hours.ToString(CultureInfo.InvariantCulture);value.durationText=value.duration;if(SameValues(original,value))changes.Remove(key);else changes[key]=new Edit{Original=Copy(original),Value=value};}
    internal void Reset(DowntimeRow original){changes.Remove(Key(original));}
    internal List<DowntimeRow> Apply(List<DowntimeRow> originals){return originals.Select(original=>{var row=Copy(original);Edit edit;if(changes.TryGetValue(Key(original),out edit)){row.remark=edit.Value.remark;row.duration=edit.Value.duration;row.durationText=edit.Value.durationText;}return row;}).ToList();}
    internal List<DowntimeRow> Merge(List<DowntimeRow> fresh,Func<LocalEditConflict,OriginalChangeChoice?> resolve){
        // Resolve on a fork: cancelling any conflict must leave all prior edits intact.
        var staged=Fork();var keys=new HashSet<string>(StringComparer.Ordinal);
        foreach(var original in fresh){string key=Key(original);if(!keys.Add(key))throw new InvalidDataException("중복된 비가동 기록번호입니다.");Edit edit;if(!staged.changes.TryGetValue(key,out edit))continue;
            if(!SameValues(edit.Original,original)){
                var answer=resolve(new LocalEditConflict{PreviousOriginal=Copy(edit.Original),LatestOriginal=Copy(original),Local=Copy(edit.Value)});
                if(!answer.HasValue)throw new OperationCanceledException("ERP 원본 변경 선택을 취소했습니다.");
                if(answer.Value==OriginalChangeChoice.UseLatestErp){staged.changes.Remove(key);continue;}
                edit.Original=Copy(original);if(SameValues(original,edit.Value))staged.changes.Remove(key);
            }
        }
        var working=staged.Apply(fresh);changes.Clear();foreach(var pair in staged.changes)changes.Add(pair.Key,pair.Value);return working;
    }
}

static class LocalEditTests {
    internal static List<DowntimeRow> Demo(){return new List<DowntimeRow>{new DowntimeRow{recordId="QA-1",bizUnit="2",workCenter="검증 설비 A",date="2026-12-11",reason="설비고장수리",remark="실린더 누유",duration="2"},new DowntimeRow{recordId="QA-2",bizUnit="2",workCenter="검증 설비 B",date="2026-12-11",reason="설비수리",remark="센서 미감지",duration="1.5"}};}
    internal static void Run(Action<bool,string> check){
        var day=new DateTime(2026,12,11);
        var a=new DowntimeRow{recordId="101",bizUnit="2",workCenter="A",date="2026-12-11",reason="고장 수리",remark="실린더 누유",duration="2",durationText="2"};
        var b=new DowntimeRow{recordId="102",bizUnit="2",workCenter="B",date=a.date,reason="고장",remark="센서 미감지",duration="1.5"};
        var originals=new List<DowntimeRow>{a,b};var session=new LocalEditSession();session.Set(a,"센서 미감지\n수리",0.5m);var working=session.Apply(originals);
        check(a.remark=="실린더 누유"&&a.duration=="2"&&working[0]!=a,"ERP 취득 원본과 수정 사본 분리");
        var rank=Analysis.Calculate(working,day,day);var causes=CauseAnalysis.Build(working);CauseAnalysis.Validate(rank,causes);
        check(rank[0].Name=="B"&&rank.Sum(r=>r.Hours)==2&&rank.Sum(r=>r.Count)==2,"수정 시간으로 순위·합계 갱신, 기록수 유지");
        check(causes["A"].Representative=="센서 문제"&&causes["A"].Records[0].Source.remark.Contains("\n"),"수정 내용으로 대표 원인·상세 갱신");
        var current=MainForm.ResultCsv(rank,causes);check(current.Contains("센서 문제")&&current.Contains(",0.5,"),"CSV에 수정 원인·시간 반영");
        int asked=0;working=session.Merge(originals,c=>{asked++;return OriginalChangeChoice.UseLatestErp;});check(asked==0&&working[0].duration=="0.5","같은 기록 재조회 시 수정 유지");
        session.Merge(new List<DowntimeRow>{b},c=>OriginalChangeChoice.UseLatestErp);check(session.Count==1&&session.Apply(originals)[0].duration=="0.5","다른 조회 기간에서도 수정 캐시 유지, 기록 추가 안 함");
        var latest=LocalEditSession.Copy(a);latest.duration="3";latest.remark="유압 펌프 누유";
        working=session.Merge(new List<DowntimeRow>{latest,b},c=>{asked++;check(c.PreviousOriginal.duration=="2"&&c.LatestOriginal.duration=="3"&&c.Local.duration=="0.5","ERP 변경 비교에 이전·최신·수정값 제공");return OriginalChangeChoice.KeepLocal;});
        check(asked==1&&working[0].duration=="0.5"&&latest.duration=="3","ERP 원본 변경 알림 후 프로그램 수정값 유지");
        session.Merge(new List<DowntimeRow>{latest,b},c=>{asked++;return OriginalChangeChoice.UseLatestErp;});check(asked==1,"같은 최신 원본은 변경 알림 반복 안 함");
        var newer=LocalEditSession.Copy(latest);newer.remark="센서 파손";working=session.Merge(new List<DowntimeRow>{newer,b},c=>OriginalChangeChoice.UseLatestErp);check(session.Count==0&&working[0].remark=="센서 파손"&&working[0].duration=="3","최신 ERP 값 선택은 로컬 수정 해제");
        session.Set(a,"임시",0);session.Reset(a);check(!session.Has(a)&&session.Apply(originals)[0].duration=="2","ERP 원본으로 되돌리기는 사본만 복원");
        session.Set(a,"",0);check(session.Apply(originals)[0].duration=="0"&&CauseAnalysis.Build(session.Apply(originals))["A"].Representative=="대표 원인 확인 불가","0시간·빈 내용 허용, 대표 원인 재분류");
        var fork=session.Fork();fork.Reset(a);check(session.Has(a)&&!fork.Has(a),"적용 전 취소용 편집 사본 분리");
        bool cancelled=false;try{session.Merge(new List<DowntimeRow>{latest,b},c=>null);}catch(OperationCanceledException){cancelled=true;}check(cancelled&&session.Apply(originals)[0].remark=="","원본 변경 선택 취소 시 수정값 보존");
        session.Set(b,"로컬B",0.25m);var latestB=LocalEditSession.Copy(b);latestB.duration="5";int n=0;try{session.Merge(new List<DowntimeRow>{latest,latestB},c=>++n==1?(OriginalChangeChoice?)OriginalChangeChoice.UseLatestErp:null);}catch(OperationCanceledException){}check(session.Count==2&&session.Has(a),"여러 충돌 중 취소하면 앞선 선택도 적용 안 함");
        check(new LocalEditSession().Count==0&&new LocalEditSession().Apply(originals)[0].duration=="2","새 프로그램 세션은 임시 수정 없이 시작");
        check(LocalEditSession.ParseEditedHours(" 1.50 ")==1.5m,"소수 시간 입력");foreach(var bad in new[]{"-1","","abc","NaN","1:30"}){bool failed=false;try{LocalEditSession.ParseEditedHours(bad);}catch(InvalidDataException){failed=true;}check(failed,"잘못된 수정 시간 거부: "+bad);}
        session.Set(a,a.remark,2);check(!session.Has(a),"원본과 같은 값 적용 시 수정 표시 해제");
    }
}

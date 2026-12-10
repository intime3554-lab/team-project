from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Image
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.enums import TA_LEFT
from pathlib import Path

pdfmetrics.registerFont(TTFont('MG',r'C:\Windows\Fonts\malgun.ttf'))
pdfmetrics.registerFont(TTFont('MGB',r'C:\Windows\Fonts\malgunbd.ttf'))
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name='K',fontName='MG',fontSize=10,leading=16,spaceAfter=7,wordWrap='CJK'))
styles.add(ParagraphStyle(name='KT',fontName='MGB',fontSize=23,leading=32,spaceAfter=16,wordWrap='CJK'))
styles.add(ParagraphStyle(name='KH',fontName='MGB',fontSize=14,leading=21,spaceBefore=12,spaceAfter=10,wordWrap='CJK'))
styles.add(ParagraphStyle(name='KS',fontName='MG',fontSize=8.4,leading=13,spaceAfter=4,wordWrap='CJK'))
styles.add(ParagraphStyle(name='KB',fontName='MGB',fontSize=10,leading=16,spaceAfter=7,wordWrap='CJK'))
story=[]
def p(t,s='K'): return Paragraph(t,styles[s])
def add(t,s='K'): story.append(p(t,s))
def h(t): add(t,'KH')
def table(headers,rows,widths):
    data=[[p(x,'KB') for x in headers]]+[[p(str(x),'KS') for x in row] for row in rows]
    t=Table(data,colWidths=widths,repeatRows=1,hAlign='LEFT')
    t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#E8EDF2')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),9),('RIGHTPADDING',(0,0),(-1,-1),9),('TOPPADDING',(0,0),(-1,-1),8),('BOTTOMPADDING',(0,0),(-1,-1),7),('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#607080')),('LINEBELOW',(0,1),(-1,-1),.35,colors.HexColor('#D5DBE1'))]))
    story.append(t)
def page(): story.append(PageBreak())

add('설비투자 심의안','KB')
add('벤딩파이프 엔드커팅<br/>레이저 설비 도입 투자심의보고서','KT')
add('작성일 2026년 12월 8일  |  원 검토안 2026년 9월 15일  |  우신공업주식회사','KS')
h('1 심의 요지')
add('벤딩파이프 엔드커팅을 기존 원형톱 방식에서 레이저 방식으로 전환하는 5,600만 원의 설비투자안을 심의한다. 유휴 용접로봇과 외부축을 활용하고 레이저 구성품 및 자동 공급장치를 도입하여 성인화와 생산성 향상을 추진한다. 대표 2개 품목의 시범 적용으로 개선효과를 검증한 후 순차적으로 확대하는 안이다. [원본 2쪽]')
table(['항목','심의안'],[
('투자금액','56,000천 원 = 5,600만 원. 구매·수입 46,000천 원 및 자작공사 10,000천 원'),
('적용 대상','KA4 Ctr In Pipe 및 KA4 Ctr Out Pipe 2개 품목 우선 적용'),
('생산성 목표','각각 100 → 180 UPH, 130 → 240 UPH. 원본 표현 기준 80%, 85% 향상'),
('연간 비용절감','68,900천 원. 생산성 이익 27,500천 원 + 성인화 1명 노무비 41,400천 원'),
('원본 경제성','발생비용 8,400천 원 차감 후 유형효과 60,500천 원, 회수기간 0.93년, 수익률 123%'),
('심의 의견','5,600만 원 투자안에 대해 조건부 승인 검토. 절감효과 중복 여부, 운영비 및 예산 범위 확인 후 집행')],[100,407])
h('주요 승인 조건')
add('생산성 이익과 성인화 노무비의 산출 근거를 대조하고 중복 계상 여부를 확인한다. 전력·압축공기·유지보수비를 반영한 현금흐름을 재산정한다. 유휴 로봇과 외부축의 실제 활용 가능성, 양산 품질 및 안전성을 검증한다. 표지 수기 메모의 추가 로봇 약 4,000만 원 및 총투자 약 1억 원 취지는 본문 예산과 구분하여 적용 여부를 확정한다.')
page(); h('2 도입 방안과 대상 품목')
add('현행 기계식 절단은 수동작업으로 생산성이 낮다는 것이 원본의 문제 인식이다. 유휴 용접로봇 및 외부축을 활용해 내재화하고 레이저 발진기, 커팅헤드, 수냉장치 등 부대설비를 구매하는 방식이다. 공수 절감에 따른 수율·생산성 향상과 Taper Cut, Piercing, Notching 동시가공을 기대한다. [원본 2쪽]')
table(['품목','기존 UPH','목표 UPH','2026년 계획'],[
('KA4 Ctr In Pipe / 28693-R0320','100','180','5,001개'),
('KA4 Ctr Out Pipe / 28693-R0130','130','240','183,786개')],[235,72,72,128])
add('품번은 원본 4쪽 비교표 기준이며, 7쪽 품목 목록에는 H 접두어가 붙어 있다. 두 품목은 모두 SUS409AL, 관경 60.5 mm, 두께 1.0 mm로 기재된다. [원본 4·7쪽]','KS')
h('물량 기준 가공시간 검산')
add('동일 계획물량을 기존·목표 UPH로 나누면 두 품목의 연간 순가공시간은 약 1,463.7시간에서 793.6시간으로 줄어 약 670.2시간이 감소한다. 이는 투입·취출·셋업·비가동을 추가하지 않은 단순 계산이며, 성인화 1명의 근거를 단독으로 입증하지는 않는다. 물량 가중 종합 생산성 향상률은 약 84.5%로, 원본의 83%와 계산 기준을 대조해야 한다.')
h('공법 비교')
table(['구분','레이저','원형톱'],[
('장점','다품종 대응, Cut·Hole·Notch 통합, 버 및 세정 공수 감소, 소재 손실 축소','설비비 저렴, 열영향 없음, 직각도·용접 개선 정합성 양호, 정비 용이'),
('주의점','초기 비용, 전용 콤프레셔 운전비, 열영향·산화·리캐스트층, 내부 스패터, 흄 및 보수 난도','품목별 전용지그 2,000천 원과 제작기간, 버·탈지세척, 커프 손실 3 mm, 톱날 마모·교환')],[65,221,221])
add('위 장단점은 원본의 공법 비교 의견이다. 실제 버 발생, 용접성·내식성 및 후처리 생략 가능 여부는 시범가공과 품질 승인으로 확정한다. [원본 3쪽]','KS')
page(); h('3 투자비 세부 내역')
table(['구분','내용','금액 천 원'],[
('레이저 세트','Laser Source RFL-C3000S-CE, 냉각 Hanli 3000H, Cutting Head BT240S 및 제어·높이조절·회전축 등 구성품','33,000'),
('콤프레셔','15 kW, 16 bar, 60 Hz, 1대','8,000'),
('수입 부대비용','원본 일괄 예산','5,000'),
('구매 및 수입 소계','중국 수입 레이저 세트 및 부대비용','46,000'),
('자작공사','벤딩파이프 자동 공급장치 재료비 및 구매 부품비용','10,000'),
('합계','본문 및 상세 예산 일치','56,000')],[105,302,100])
add('원본 6쪽 기준. 세금·운송·설치·안전설비 포함 여부는 상세 견적 및 공급 범위에서 확인한다. 본문은 기존 로봇 활용을 전제로 하며 로봇 신규 구매비는 위 합계에 별도 표시되어 있지 않다.','KS')
h('4 원본 경제성 분석과 검산')
table(['구분','금액 천 원','산출 및 판단'],[
('생산성 이익 증가','27,500','생산성 83% 향상에 따른 인건비 절감으로 기재'),
('성인화 노무비 절감','41,400','1명 연간 노무비 절감'),
('비용절감 소계','68,900','27,500 + 41,400'),
('금융비용','2,800','56,000 × 5%'),
('감가상각비','5,600','56,000 ÷ 10년'),
('발생비용 소계','8,400','2,800 + 5,600'),
('유형효과 절감금액','60,500','68,900 - 8,400'),
('원본 회수기간','0.93년','56,000 ÷ 60,500 = 0.9256년, 약 11.1개월'),
('원본 투자수익률','123%','68,900 ÷ 56,000 × 100 = 123.04%')],[155,90,262])
add('원본 4~5쪽. 수익률 123%는 발생비용 차감 전 비용절감액을 분자로 사용한다. 회수기간에는 차감 후 유형효과를 사용하므로 두 지표의 기준이 다르다. 원본의 수익률 산출근거 끝에 있는 ×1.0 표기는 123% 결과와 맞지 않으며 백분율 환산은 ×100이다.','KS')
page(); h('5 경제성 보완과 투자 리스크')
add('원본의 산술 합계와 회수기간은 확인되나, 투자 판단을 위해서는 비용절감의 실현 가능성과 현금흐름을 추가 검증해야 한다. 원본 수치와 아래 검토 의견을 구분하여 심의한다.')
table(['항목','검토 의견 및 집행 조건'],[
('절감액 중복 가능성','27,500천 원과 41,400천 원이 모두 인건비 효과다. 작업별 시간, 인원 배치 및 실제 인력 감소·재배치 계획으로 중복 여부 확인'),
('운영비 미반영','원본 기타경비는 금액 없이 표시되며 수리비 관련 수기 메모가 있다. 전용 콤프레셔, 전력·가스·소모품·광학계·보전비 증분 반영'),
('감가상각과 회수기간','감가상각은 비현금 비용이다. 원본 0.93년은 해당 비용 차감 후 지표로 보존하고, 현금회수기간을 별도 산출'),
('추가 로봇 예산','표지에 레이저 56,000, 핸들링 로봇 40,000 및 투자비 약 1억 원 취지의 수기 내용이 보인다. 수기 금액 단위와 신규 로봇 필요 여부 확인'),
('품질과 안전','열영향·산화·용접성·내부 스패터를 평가하고 차광·집진·인터록 등 안전조치 완료'),
('도입 및 보수','유휴 설비 가용성, 제어 연동, 예비품·서비스·작업자 교육과 대체생산 방안 확인')],[116,391])
h('현금흐름 관점의 참고 계산')
add('연간 절감액 68,900천 원이 모두 실현되고, 금융비용 2,800천 원만 현금비용으로 차감하며 세금과 기타 운영비를 제외하면 연간 효과는 66,100천 원, 단순 회수기간은 약 0.85년이다. 이는 확정 경제성 수치가 아닌 계산 기준 비교용이다. 생산성 이익 27,500천 원을 제외하고 성인화 효과만 인정하는 경우 같은 조건의 회수기간은 약 1.45년으로 늘어난다.')
h('6 추진 일정과 의결 제안')
add('원본 일정은 9/30 사양검토 → 10/16 실행품의 → 11/20 공사착수 → 11/29 Try Out → 12/10 4M변경 → 12/30 효과파악이다. 2026년 9월 작성안의 계획이며 현재 진행실적은 확인되지 않았으므로, 집행 전 실적과 잔여 일정을 갱신한다. [원본 1~2쪽]')
add('의결 제안: 기존 유휴 로봇과 외부축을 활용하는 56,000천 원 투자안을 조건부 승인 검토한다. 절감액 중복 검증, 추가 운영비 반영, 상세 견적·안전·품질 조건을 충족한 후 집행한다. 신규 핸들링 로봇이 필요하여 투자 범위나 금액이 증가하는 경우 변경 예산으로 재심의한다.','KB')
add('근거자료: 「1. 레이저 커팅기 적용 검토 보고서.pdf」 1~7쪽. 원본의 본문·표·필기 내용을 페이지 전체 렌더링으로 확인. 본 보고서의 승인 조건과 참고 계산은 심의를 위한 추가 검토 의견이다.','KS')
out=Path('output/벤딩파이프_레이저설비_투자심의보고서_수정본.pdf')
def footer(c,d):
    c.setFont('MG',8); c.setFillColor(colors.HexColor('#677482'))
    c.drawString(44,27,'벤딩파이프 엔드커팅 레이저 설비 도입 투자심의')
    c.drawRightString(551,27,str(d.page))
doc=SimpleDocTemplate(str(out),pagesize=(595.28,841.89),rightMargin=44,leftMargin=44,topMargin=35,bottomMargin=43,title='벤딩파이프 엔드커팅 레이저 설비 도입 투자심의보고서',author='')
doc.build(story,onFirstPage=footer,onLaterPages=footer)
print(out.resolve())
import fitz
d=fitz.open(out)
print('PAGES',len(d))
for i,pg in enumerate(d):
    pg.get_pixmap(matrix=fitz.Matrix(1.25,1.25)).save(f'tmp/pdfs/revised-{i+1}.png')
    print(i+1,len(pg.get_text()))



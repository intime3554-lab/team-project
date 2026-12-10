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
styles.add(ParagraphStyle(name='K',fontName='MG',fontSize=10.5,leading=17,spaceAfter=7,wordWrap=None,splitLongWords=False))
styles.add(ParagraphStyle(name='KT',fontName='MGB',fontSize=21,leading=29,spaceAfter=10,wordWrap=None,splitLongWords=False))
styles.add(ParagraphStyle(name='KH',fontName='MGB',fontSize=14,leading=21,spaceBefore=8,spaceAfter=7,wordWrap=None,splitLongWords=False))
styles.add(ParagraphStyle(name='KS',fontName='MG',fontSize=9.5,leading=15,spaceAfter=4,wordWrap=None,splitLongWords=False))
styles.add(ParagraphStyle(name='KB',fontName='MGB',fontSize=10.5,leading=17,spaceAfter=7,wordWrap=None,splitLongWords=False))
story=[]
def p(t,s='K'): return Paragraph(t,styles[s])
def add(t,s='K'): story.append(p(t,s))
def h(t): add(t,'KH')
def table(headers,rows,widths):
    data=[[p(x,'KB') for x in headers]]+[[p(str(x),'KS') for x in row] for row in rows]
    t=Table(data,colWidths=widths,repeatRows=1,hAlign='LEFT')
    t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#E8EDF2')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),9),('RIGHTPADDING',(0,0),(-1,-1),9),('TOPPADDING',(0,0),(-1,-1),6),('BOTTOMPADDING',(0,0),(-1,-1),5),('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#607080')),('LINEBELOW',(0,1),(-1,-1),.35,colors.HexColor('#D5DBE1'))]))
    story.append(t)
def page(): story.append(PageBreak())

add('투자심의 요약 보고','KB')
add('파이프 절단 공정 개선을 위한<br/>레이저 설비 도입 검토','KT')
add('2026년 12월 8일  |  우신공업주식회사  |  금액 단위 만 원','KS')
h('1 보고 요지')
add('파이프 끝을 작업자가 커팅기로 자르는 공정을 로봇과 레이저로 자동화하고자 합니다.<br/>기존에 사용하지 않는 로봇을 활용하는 조건으로 투자비는 <b>5,600만 원</b>이며, 원 검토안은 <b>약 11개월 만에 투자비를 회수</b>할 것으로 예상합니다.<br/>먼저 2개 품목에 적용해 효과를 확인한 뒤 확대하는 방안입니다.'.replace('<b>','<font name="MGB">').replace('</b>','</font>'))
h('2 무엇이 달라지는가')
table(['현재','도입 후 목표'],[
('작업자가 커팅기로 파이프 끝을 절단','로봇이 레이저로 절단<br/>작업 부담과 소요시간 감소'),
('품목에 따라 별도 고정도구와 후처리 필요','여러 형상에 대응<br/>절단 후 다듬기·세척 작업 감소 기대')],[253,254])
add('레이저는 빛의 에너지를 이용해 금속을 자르는 방식입니다. 실제 품질과 후처리 생략 가능 여부는 시험 생산으로 확인합니다.','KS')
table(['우선 적용 품목','현재 시간당 생산량','도입 후 목표'],[
('KA4 중앙부 입구 파이프','100개','180개  /  80% 증가'),
('KA4 중앙부 출구 파이프','130개','240개  /  약 85% 증가')],[197,145,165])
h('3 얼마를 투자하는가')
table(['투자 항목','금액'],[
('레이저 장비 및 관련 구성품','3,300'),
('압축공기 공급장치','800'),
('수입 부대비용','500'),
('파이프 자동 공급장치 자체 제작','1,000'),
('합계','5,600')],[387,120])
add('전제: 기존 로봇을 재사용하는 예산입니다. 새 로봇 구매가 필요하면 총투자비가 달라집니다.','KB')
page()
add('레이저 설비 도입 검토  |  기대효과와 결정 사항','KH')
h('4 투자비를 얼마나 빨리 회수하는가')
table(['원 검토안의 계산','연간 금액'],[
('작업 속도 개선에 따른 인건비 절감','2,750'),
('필요 작업인원 1명 감소에 따른 인건비 절감','4,140'),
('연간 절감액 합계','6,890'),
('차감 비용  /  이자 280 + 장비 가치 감소분 560','840'),
('원 검토안의 연간 효과','6,050')],[387,120])
add('원본 계산: 투자비 5,600 ÷ 연간 효과 6,050 = 약 0.93년, 즉 약 11개월.<br/>원본의 투자수익률 123%는 차감 전 절감액 6,890을 투자비 5,600으로 나눈 값입니다. 두 지표의 계산 기준은 서로 다릅니다.','KS')
add('위 수치는 예상치입니다. 두 인건비 절감 항목의 중복 여부와 추가 운영비를 확인해야 합니다.<br/>장비 가치 감소분은 현금 지출이 아니므로 현금 기준 회수기간도 별도로 계산해야 합니다.')
h('5 승인 전에 확인할 핵심 사항')
table(['확인 사항','확인해야 하는 이유'],[
('기존 로봇 활용 가능 여부','표지 수기에는 추가 로봇 약 4,000만 원과 총투자 약 1억 원 취지의 메모가 있습니다. 본문 5,600만 원 예산과 구분해 확정해야 합니다.'),
('연간 절감액의 실현 가능성','작업 속도 개선과 1명 감소 효과의 중복을 점검하고, 인력 운영계획 및 추가 운영비를 반영해야 합니다.'),
('제품 품질과 작업 안전','절단 열로 인한 품질 변화, 파이프 안쪽의 금속 튐을 시험하고 차광·분진 제거 등 안전조치를 확인해야 합니다.')],[166,341])
h('6 결정 요청 사항')
add('기존 로봇을 활용하는 5,600만 원 투자안의 조건부 승인을 검토해 주시기 바랍니다.<br/>위 3가지 사항을 확인한 후 발주하고, 새 로봇 구매 등으로 투자금액이 늘어나면 변경 예산을 다시 보고하는 방안을 제안합니다.','KB')
add('추진 방식: 2개 품목 시험 생산 → 품질·속도 및 절감액 확인 → 적용 확대. 원본 일정은 2026년 12월 30일 효과 확인을 목표로 하므로 현재 진행상황을 확인해 일정을 갱신해야 합니다.','KS')
add('근거: 「레이저 커팅기 적용 검토 보고서」 2026년 9월 15일자, 1~7쪽. 투자비·목표·예상 효과는 원본 수치이며, 승인 전 확인사항과 의결안은 추가 검토 의견입니다.','KS')
out=Path('output/레이저설비_투자심의_2쪽요약_가독성개선.pdf')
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
    pg.get_pixmap(matrix=fitz.Matrix(1.25,1.25)).save(f'tmp/pdfs/executive-{i+1}.png')
    print(i+1,len(pg.get_text()))



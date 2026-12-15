using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;

static class ChartGroups {
    internal static List<Tuple<int,int>> Build(int count){var result=new List<Tuple<int,int>>();for(int start=0;start<count;){int n=count-start>=14?10:count-start;result.Add(Tuple.Create(start,n));start+=n;}return result;}
}
sealed class CauseChart:UserControl {
    static readonly Color[] Palette={Color.FromArgb(37,99,235),Color.FromArgb(234,88,12),Color.FromArgb(22,163,74),Color.FromArgb(147,51,234),Color.FromArgb(220,38,38),Color.FromArgb(8,145,178),Color.FromArgb(202,138,4),Color.FromArgb(219,39,119),Color.FromArgb(79,70,229),Color.FromArgb(13,148,136),Color.FromArgb(120,53,15),Color.FromArgb(101,163,13),Color.FromArgb(192,38,211)};
    readonly FlowLayoutPanel pages=new FlowLayoutPanel();readonly Label title=new Label();readonly PieCanvas pie=new PieCanvas();
    readonly Func<Dictionary<string,CenterDetails>> read;
    List<CauseSummary> all=new List<CauseSummary>();List<Tuple<int,int>> groups=new List<Tuple<int,int>>();int page;
    internal CauseChart(Func<Dictionary<string,CenterDetails>> source){
        read=source;BackColor=Color.White;Padding=new Padding(10);Dock=DockStyle.Fill;AutoScroll=true;
        var layout=new TableLayoutPanel{Dock=DockStyle.Top,Height=600,RowCount=3,ColumnCount=1};layout.RowStyles.Add(new RowStyle(SizeType.Absolute,52));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,64));layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));Controls.Add(layout);
        Resize+=(s,e)=>layout.Height=Math.Max(560,ClientSize.Height-Padding.Vertical);
        title.Dock=DockStyle.Fill;title.Font=new Font("맑은 고딕",11,FontStyle.Bold);title.ForeColor=Color.FromArgb(29,49,78);layout.Controls.Add(title,0,0);pages.Dock=DockStyle.Fill;pages.AutoScroll=true;layout.Controls.Add(pages,0,1);pie.Dock=DockStyle.Fill;layout.Controls.Add(pie,0,2);
    }
    internal void RefreshData(){all=CauseAnalysis.Overall(read()).Where(c=>!c.Excluded).ToList();groups=ChartGroups.Build(all.Count);page=Math.Min(page,Math.Max(0,groups.Count-1));foreach(Control old in pages.Controls.Cast<Control>().ToArray())old.Dispose();for(int i=0;i<groups.Count;i++){int chosen=i;var g=groups[i];var button=new Button{Text=(g.Item1+1)+"위 ~ "+(g.Item1+g.Item2)+"위",AutoSize=true,Height=32,FlatStyle=FlatStyle.Flat,Margin=new Padding(2)};button.Click+=(s,e)=>{page=chosen;Render();};pages.Controls.Add(button);}Render();}
    void Render(){var shown=groups.Count==0?new List<CauseSummary>():all.Skip(groups[page].Item1).Take(groups[page].Item2).ToList();int start=groups.Count==0?0:groups[page].Item1;long total=shown.Sum(c=>(long)c.Count);title.Text=shown.Count==0?"원인별 발생 비중\n분류 가능한 원인이 없습니다.":string.Format("{0}위 ~ {1}위 · {2:N0}회\n선택 구간 합계 = 100%",start+1,start+shown.Count,total);for(int i=0;i<pages.Controls.Count;i++){pages.Controls[i].BackColor=i==page?Color.FromArgb(31,99,200):Color.FromArgb(237,242,249);pages.Controls[i].ForeColor=i==page?Color.White:Color.FromArgb(29,49,78);}pie.SetData(shown,Palette);}
}
sealed class PieCanvas:Control {
    List<CauseSummary> data=new List<CauseSummary>();Color[] colors=new Color[0];
    internal PieCanvas(){DoubleBuffered=true;BackColor=Color.White;ResizeRedraw=true;AccessibleName="원인명이 직접 표시되는 원형 그래프";}
    internal void SetData(List<CauseSummary> values,Color[] palette){data=values;colors=palette;AccessibleDescription=string.Join(" / ",data.Select(d=>d.Name+" "+d.Count+"회"));Invalidate();}
    sealed class OutsideLabel {internal int Index;internal bool Right;internal float Y,Height;internal string Text;internal PointF Edge;internal RectangleF Box;}
    internal static string LabelText(string name,int count,double percent){return name.Replace("·","·\n").Replace(" 복합 문제","\n복합 문제")+"\n"+count+"회 · "+percent.ToString("0.0",System.Globalization.CultureInfo.InvariantCulture)+"%";}
    static bool Fits(RectangleF box,PointF center,float radius,float start,float sweep){foreach(var p in new[]{new PointF(box.Left,box.Top),new PointF(box.Right,box.Top),new PointF(box.Left,box.Bottom),new PointF(box.Right,box.Bottom)}){double dx=p.X-center.X,dy=p.Y-center.Y;if(dx*dx+dy*dy>radius*radius)return false;double angle=(Math.Atan2(dy,dx)*180/Math.PI-start+720)%360;if(angle>sweep)return false;}return true;}
    static GraphicsPath Ring(RectangleF outer,RectangleF inner,float start,float sweep){var path=new GraphicsPath();path.AddArc(outer,start,sweep);path.AddArc(inner,start+sweep,-sweep);path.CloseFigure();return path;}
    static bool RingFits(RectangleF box,PointF center,float radius,float inner,float tilt,float start,float sweep){foreach(var p in new[]{new PointF(box.Left,box.Top),new PointF(box.Right,box.Top),new PointF(box.Left,box.Bottom),new PointF(box.Right,box.Bottom)}){double dx=p.X-center.X,dy=(p.Y-center.Y)/tilt,r=dx*dx+dy*dy;if(r>radius*radius||r<inner*inner)return false;double angle=(Math.Atan2(dy,dx)*180/Math.PI-start+720)%360;if(angle>sweep)return false;}return true;}
    internal static string CenterText(long total){return "구간 합계\n"+total.ToString("N0",System.Globalization.CultureInfo.InvariantCulture)+"회";}
    protected override void OnPaint(PaintEventArgs e){
        base.OnPaint(e);var g=e.Graphics;g.SmoothingMode=SmoothingMode.AntiAlias;long total=data.Sum(c=>(long)c.Count);
        if(total==0||Width<100||Height<100){TextRenderer.DrawText(g,"표시할 원인 없음",Font,ClientRectangle,Color.Gray,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);return;}
        const float tilt=0.80f,depth=18;float side=Math.Min(165,Width*0.23f),diameter=Math.Max(40,Math.Min(Width-2*side-24,(Height-45)/tilt));float radius=diameter/2;var center=new PointF(Width/2f,(Height-depth)/2f);var circle=new RectangleF(center.X-radius,center.Y-radius*tilt,diameter,diameter*tilt);float holeRadius=radius*0.44f;var hole=new RectangleF(center.X-holeRadius,center.Y-holeRadius*tilt,holeRadius*2,holeRadius*2*tilt);var outside=new List<OutsideLabel>();
        // Offset dark annular layers create a shallow extruded side, followed by the top face.
        for(int y=(int)depth;y>=0;y--){float angle=-90;for(int i=0;i<data.Count;i++){float sweep=(float)(360.0*data[i].Count/total);var outer=circle;var inner=hole;outer.Y+=y;inner.Y+=y;var color=colors[i%colors.Length];if(y>0)color=Color.FromArgb((int)(color.R*0.62),(int)(color.G*0.62),(int)(color.B*0.62));using(var path=Ring(outer,inner,angle,sweep))using(var brush=new SolidBrush(color)){g.FillPath(brush,path);if(y==0)using(var pen=new Pen(Color.White,1.5f))g.DrawPath(pen,path);}angle+=sweep;}}
        using(var brush=new SolidBrush(Color.FromArgb(249,251,255)))g.FillEllipse(brush,hole);using(var pen=new Pen(Color.FromArgb(214,222,235),1))g.DrawEllipse(pen,hole);
        using(var centerFont=new Font("맑은 고딕",Math.Max(10,Math.Min(17,holeRadius/5)),FontStyle.Bold))using(var brush=new SolidBrush(Color.FromArgb(29,49,78)))using(var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center})g.DrawString(CenterText(total),centerFont,brush,hole,format);
        float start=-90;
        using(var font=new Font("맑은 고딕",9.5f,FontStyle.Bold))using(var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center}){
            for(int i=0;i<data.Count;i++){
                var cause=data[i];float sweep=(float)(360.0*cause.Count/total);double mid=(start+sweep/2)*Math.PI/180;string text=LabelText(cause.Name,cause.Count,100.0*cause.Count/total);float width=Math.Min(120,radius*0.60f);var measure=g.MeasureString(text,font,(int)Math.Max(40,width),format);var point=new PointF(center.X+(float)Math.Cos(mid)*radius*0.74f,center.Y+(float)Math.Sin(mid)*radius*0.74f*tilt);var box=new RectangleF(point.X-width/2,point.Y-measure.Height/2,width,measure.Height);
                if(sweep>=25&&RingFits(box,center,radius*0.96f,holeRadius+5,tilt,start,sweep)){
                    var color=colors[i%colors.Length];double luminance=0.2126*color.R+0.7152*color.G+0.0722*color.B;using(var brush=new SolidBrush(luminance>150?Color.FromArgb(20,30,45):Color.White))g.DrawString(text,font,brush,box,format);
                }else{
                    bool right=Math.Cos(mid)>=0;float textWidth=Math.Max(55,side-12);text=cause.Name+"\n"+cause.Count+"회 · "+(100.0*cause.Count/total).ToString("0.0",System.Globalization.CultureInfo.InvariantCulture)+"%";var size=g.MeasureString(text,font,(int)(textWidth-12),format);outside.Add(new OutsideLabel{Index=i,Right=right,Y=center.Y+(float)Math.Sin(mid)*(radius*tilt+12),Height=size.Height+12,Text=text,Edge=new PointF(center.X+(float)Math.Cos(mid)*radius,center.Y+(float)Math.Sin(mid)*radius*tilt),Box=new RectangleF(right?Width-side:4,0,textWidth,size.Height+12)});
                }start+=sweep;
            }
            foreach(bool right in new[]{false,true}){
                var labels=outside.Where(l=>l.Right==right).OrderBy(l=>l.Y).ToList();float y=8;foreach(var label in labels){label.Y=Math.Max(y,label.Y-label.Height/2);y=label.Y+label.Height+6;}float bottom=Height-8;for(int n=labels.Count-1;n>=0;n--){labels[n].Y=Math.Min(labels[n].Y,bottom-labels[n].Height);bottom=labels[n].Y-6;}
                foreach(var label in labels){var box=label.Box;box.Y=Math.Max(2,label.Y);float x=right?box.Left:box.Right;using(var pen=new Pen(colors[label.Index%colors.Length],1.7f))g.DrawLines(pen,new[]{label.Edge,new PointF(right?circle.Right+7:circle.Left-7,box.Top+box.Height/2),new PointF(x,box.Top+box.Height/2)});using(var brush=new SolidBrush(Color.White))g.FillRectangle(brush,box);using(var pen=new Pen(colors[label.Index%colors.Length],1.8f))g.DrawRectangle(pen,box.X,box.Y,box.Width,box.Height);var textBox=box;textBox.Inflate(-5,-4);using(var brush=new SolidBrush(Color.FromArgb(29,49,78)))g.DrawString(label.Text,font,brush,textBox,format);}
            }
        }
    }
}

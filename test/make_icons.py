from PIL import Image,ImageDraw,ImageFilter
from pathlib import Path
base=Path(__file__).resolve().parents[1]/'icons'
for px in (16,48,128):
    k=4 if px<128 else 3
    s=px*k
    img=Image.new('RGBA',(s,s),(0,0,0,0))
    d=ImageDraw.Draw(img)
    mar=int(s*.05);r=int(s*.25)
    d.rounded_rectangle((mar,mar,s-mar-1,s-mar-1),radius=r,fill='#6068e5')
    # Draw loop-and-pointer brand mark; maintains silhouette at small sizes
    line=max(2,int(s*.08))
    d.arc((int(s*.24),int(s*.22),int(s*.66),int(s*.65)),start=48,end=338,fill='#ffffff',width=line)
    d.line([(int(s*.55),int(s*.55)),(int(s*.78),int(s*.78))],fill='#ffffff',width=line,joint='curve')
    d.line([(int(s*.78),int(s*.58)),(int(s*.78),int(s*.78)),(int(s*.58),int(s*.77))],fill='#ffffff',width=line,joint='curve')
    img.resize((px,px),Image.Resampling.LANCZOS).save(base/f'icon{px}.png')

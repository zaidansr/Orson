from pathlib import Path
import cv2,sys
root=Path(__file__).resolve().parent
for name in sys.argv[1:]:
    cap=cv2.VideoCapture(str(root/(name+'.mp4')))
    rate=cap.get(cv2.CAP_PROP_FPS)
    count=0
    while True:
        ok,a=cap.read()
        if not ok:break
        shape=a.shape; assert a.std()>4
        count+=1
        if count in [1,round(rate*2.5),round(rate*5)]:
            cv2.imwrite(str(root/'cache'/f'{name}-check{count}.png'),cv2.resize(a,(480,270),interpolation=cv2.INTER_AREA))
    cap.release()
    assert count==rate*5 and count>0
    print(name,count,rate,shape)

from pathlib import Path
import cv2, shutil
root=Path(__file__).resolve().parent
cap=cv2.VideoCapture(str(root/'Orson.mp4'))
assert cap.get(cv2.CAP_PROP_FPS)==24
i=0
while True:
    ok, image=cap.read()
    if not ok: break
    i+=1
    assert image.shape==(720,1280,3) and image.std()>5
    if i in [1,40,80,120]:
        cv2.imwrite(str(root/'cache'/f'final{i}.png'),cv2.resize(image,(480,270),interpolation=cv2.INTER_AREA))
    if i==40: poster=image
cap.release()
assert i==120,i
dest=root.parent/'public'
dest.mkdir(exist_ok=True)
assert cv2.imwrite(str(dest/'Orson.jpg'),poster,[cv2.IMWRITE_JPEG_QUALITY,96])
shutil.copyfile(root/'Orson.mp4',dest/'Orson.mp4')
print('Verified',i,'frames, 24 fps, 1280x720')

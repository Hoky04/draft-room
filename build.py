import sys
head=open('src/head.html',encoding='utf8').read()
js=open('src/app.js',encoding='utf8').read()
cfg=len(sys.argv)>1 and sys.argv[1]=='web'
out=head+('<script src="config.js"></script>\n' if cfg else '')+'<script>\n'+js+'</script>\n'
open('index.html' if cfg else 'dist-artifact.html','w',encoding='utf8',newline='').write(out)
print('ok',len(out))

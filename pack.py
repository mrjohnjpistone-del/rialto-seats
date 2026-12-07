# Copies the finished program to the Foundry folders. Never touches a data folder.
import os, shutil, subprocess
R = os.path.dirname(os.path.abspath(__file__))
ssd = subprocess.run(['powershell','-NoProfile','-c',"(Get-Volume -FileSystemLabel 'Extreme SSD' -EA SilentlyContinue).DriveLetter"],capture_output=True,text=True).stdout.strip()
for drive in ['C'] + ([ssd] if ssd else []):
    D = drive + ':/_PERSONAL/Foundry/26_Rialto_Seats'; A = D + '/app'
    os.makedirs(A, exist_ok=True)
    for f in ['server.js','engine.js','web.js','relay.js','arts.js','qrcode.js','package.json','online.json']: shutil.copy(os.path.join(R,f), A)
    shutil.copytree(os.path.join(R,'public'), A+'/public', dirs_exist_ok=True)
    shutil.copy('C:/Program Files/nodejs/node.exe', A+'/node.exe')
    for f in os.listdir(os.path.join(R,'launcher')): shutil.copy(os.path.join(R,'launcher',f), D)
    print(D, os.listdir(D))

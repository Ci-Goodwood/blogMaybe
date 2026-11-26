import os
import sys
import posixpath
import paramiko

# 用法：
# python upload_dir.py <本地目录> <远端目录> <主机> <用户名> <密码>
# 例：
# python upload_dir.py "C:\Users\31118\vue\client\dist" "/data/data/com.termux/files/home/vue/client/dist" 192.168.5.5 u0_a288 dfyxsbzzjtsdl88

if len(sys.argv) < 6:
    print("usage: python upload_dir.py <local_dir> <remote_dir> <host> <user> <password>")
    sys.exit(1)

local_dir, remote_dir, host, user, password = sys.argv[1:6]

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(host, port=8022, username=user, password=password, timeout=20)
sftp = ssh.open_sftp()


def ensure_remote_dir(path):
    parts = []
    cur = path
    while cur and cur != "/":
        parts.append(cur)
        cur = posixpath.dirname(cur)
    for p in reversed(parts):
        try:
            sftp.stat(p)
        except IOError:
            sftp.mkdir(p)


ensure_remote_dir(remote_dir)

count = 0
total = 0
for root, dirs, files in os.walk(local_dir):
    rel = os.path.relpath(root, local_dir)
    rdir = remote_dir if rel == "." else posixpath.join(remote_dir, rel.replace("\\", "/"))
    ensure_remote_dir(rdir)
    for name in files:
        lp = os.path.join(root, name)
        rp = posixpath.join(rdir, name)
        sftp.put(lp, rp)
        size = os.path.getsize(lp)
        count += 1
        total += size

sftp.close()
ssh.close()
print("uploaded files:", count, "bytes:", total)

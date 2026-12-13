"""검토용 복사본에만 적용한다. 기준 구성이 달라지면 자동 반영하지 않는다."""
import sys
from pathlib import Path

root = Path(sys.argv[1])
if root.resolve() == Path('/srv/gateway'):
    sys.exit("운영 파일은 install.sh를 통해 반영하세요.")


def insert(path, anchor, addition):
    file = root / path
    source = file.read_text()
    if source.count(anchor) != 1:
        sys.exit(f"기준 경로를 확인하세요. {path}")
    if anchor + addition not in source:
        file.write_text(source.replace(anchor, anchor + addition))


insert("nginx/nginx.conf", "    include /etc/nginx/conf.d/devchat-upstream.conf;\n",
       "    include /etc/nginx/conf.d/janovel.conf;\n")
insert("docker-compose.yml", "      - devchat_proxy_net\n", "      - janovel_proxy_net\n")
insert("docker-compose.yml", "    name: devchat_proxy_net\n",
       "\n  janovel_proxy_net:\n    external: true\n    name: janovel_proxy_net\n")
separator = chr(92) + "\n"
insert("scripts/cert_renew.sh", '  "api.devchat.o-r.kr:443" ' + separator,
       '  "api.janovel.o-r.kr:443" ' + separator)
(root / "nginx/conf.d/janovel.conf").write_text(Path(__file__).with_name("janovel.conf").read_text())

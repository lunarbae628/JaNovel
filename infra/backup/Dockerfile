FROM postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
RUN rm /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends python3-boto3 python3-cryptography python3-psycopg2 restic \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o 1000 -g 1000 -m 0700 /cache
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 AWS_EC2_METADATA_DISABLED=true
USER 1000:1000
WORKDIR /app
COPY backup.py .
ENTRYPOINT ["python3", "-u", "/app/backup.py"]
CMD ["schedule"]

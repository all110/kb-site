FROM python:3.12-slim

# Node 用于 JavaScript，default-jdk-headless 用于 Java；Python 镜像自带 Python
RUN apt-get update \
    && apt-get install -y --no-install-recommends nodejs default-jdk-headless \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY judge_runner.py server.py java_runner.java /app/

RUN useradd -m -u 10001 judge && chown -R judge:judge /app
USER judge

ENV PORT=8080
EXPOSE 8080
CMD ["python", "server.py"]

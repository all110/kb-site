# 在线判题服务（CloudBase Run）

`kb-judge` 是一个容器型云托管服务，把 `tools/judge_runner.py` 包装成 HTTP 接口，供线上考试页调用。

- 域名：`https://kb-judge-361534-11-1307997385.sh.run.tcloudbase.com`
- 接口：`GET /health`、`POST /api/judge`
- 运行时：Python 3.12 + Node 20 + JDK（JavaScript / Python / Java 判题）
- 配置：CPU 0.25、内存 0.5G、最小 0 实例、最大 1 实例、公网访问
- 安全：`X-Judge-Token` 令牌校验、按来源限制 CORS、每 IP 每分钟 30 次、并发 2

## 部署

源码在本目录（`Dockerfile`、`server.py`、`judge_runner.py`、`java_runner.java`）。`judge_runner.py` 与
`java_runner.java` 是 `tools/` 下同名文件的副本，修改后者后要重新复制再部署：

```bash
cp docs/yondata-kb/tools/judge_runner.py docs/yondata-kb/cloudbase/judge/judge_runner.py
cp docs/yondata-kb/tools/java_runner.java docs/yondata-kb/cloudbase/judge/java_runner.java

tcb cloudrun deploy \
  --env-id inquisitive-primate-d1b3efa9a374 \
  --service-name kb-judge \
  --source docs/yondata-kb/cloudbase/judge \
  --port 8080 \
  --min-num 0 --max-num 1 \
  --open-access-types PUBLIC \
  --env-params '{"KB_JUDGE_TOKEN":"<token>","KB_JUDGE_ORIGIN":"https://inquisitive-primate-d1b3efa9a374-1307997385.tcloudbaseapp.com"}'
```

前端配置在 `site/assets/api-config.js` 的 `KB_JUDGE_BASE` 与 `KB_JUDGE_TOKEN`。
令牌会随前端代码公开，只用于挡掉随手调用，不能当作安全边界；建议定期更换，
更换时同时更新云托管环境变量和 `api-config.js`。

## 边界

- 支持 JavaScript、Python、Java（镜像已带 default-jdk-headless）；本地 `wiki_server.py` 判 Java 需要本机安装 JDK。
- 用户代码在容器内以非 root 子进程执行，限制时间、输出和临时目录；但不是每份代码一个
  独立容器，代码之间共享同一个实例的 `/tmp` 和网络，只适合个人/小范围使用。
- 服务公网可访问，若担心滥用，可把 `MaxNum` 设为 1 并降低每 IP 限额，或关闭公网改用内网访问。

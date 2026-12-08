// CloudBase 后端地址（HTTP 访问服务）
// 本地 localhost 开发时优先用同源 API；静态托管（CloudBase / GitHub Pages / file://）回退到这里。
window.KB_API_BASE = "https://inquisitive-primate-d1b3efa9a374-1307997385.ap-shanghai.app.tcloudbase.com";

// 在线判题服务（CloudBase 云托管）
window.KB_JUDGE_BASE = "https://kb-judge-361534-11-1307997385.sh.run.tcloudbase.com";
// 判题令牌只用于挡掉随手调用，前端可见，不当作安全边界
window.KB_JUDGE_TOKEN = "5d68aa51f9b889f67d95f0b782fb9267";

import java.io.File;
import java.lang.reflect.Array;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 判题入口：读取 tests.json，反射调用 Solution 的入口方法，把结果写入 result.json。 */
public class Main {
    public static void main(String[] args) {
        try {
            run();
        } catch (Throwable t) {
            write("{\"compile\":" + Json.quote("判题器异常：" + t) + "}");
        }
    }

    static void run() throws Exception {
        String cfgText = new String(Files.readAllBytes(Paths.get("tests.json")), StandardCharsets.UTF_8);
        Json cfg = Json.parse(cfgText);
        String entry = cfg.get("entry").str;
        Json tests = cfg.get("tests");

        Class<?> cls;
        try {
            cls = Class.forName("Solution");
        } catch (Throwable t) {
            write("{\"compile\":" + Json.quote("没有找到 class Solution") + "}");
            return;
        }

        Method method = null;
        for (Method m : cls.getDeclaredMethods()) {
            if (m.getName().equals(entry)) {
                method = m;
                break;
            }
        }
        if (method == null) {
            write("{\"missing\":" + Json.quote(entry) + "}");
            return;
        }
        method.setAccessible(true);
        Object instance = null;
        if (!Modifier.isStatic(method.getModifiers())) {
            instance = cls.getDeclaredConstructor().newInstance();
        }

        StringBuilder results = new StringBuilder();
        for (Json t : tests.arr) {
            String input = t.get("input").str;
            String expected = t.get("expected").str;
            List<Object> argList = Json.toList(Json.parse(input));
            Class<?>[] types = method.getParameterTypes();
            Type[] generic = method.getGenericParameterTypes();
            Object[] callArgs = new Object[types.length];
            for (int i = 0; i < types.length; i++) {
                Object v = i < argList.size() ? argList.get(i) : null;
                callArgs[i] = Coerce.convert(v, types[i], generic[i]);
            }
            long start = System.currentTimeMillis();
            if (results.length() > 0) results.append(',');
            try {
                Object ret = method.invoke(instance, callArgs);
                String got = Json.write(Coerce.normalize(ret));
                String exp = Json.canonical(expected);
                boolean ok = got.equals(exp);
                results.append("{\"ok\":").append(ok)
                        .append(",\"got\":").append(Json.quote(got))
                        .append(",\"expected\":").append(Json.quote(expected))
                        .append(",\"ms\":").append(System.currentTimeMillis() - start).append('}');
            } catch (InvocationTargetException e) {
                Throwable cause = e.getCause() == null ? e : e.getCause();
                results.append("{\"ok\":false,\"error\":").append(Json.quote(String.valueOf(cause)))
                        .append(",\"expected\":").append(Json.quote(expected))
                        .append(",\"ms\":").append(System.currentTimeMillis() - start).append('}');
            }
        }
        write("{\"results\":[" + results + "]}");
    }

    static void write(String text) {
        try {
            Files.write(Paths.get("result.json"), text.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }

    /** 极简 JSON：只覆盖判题需要的对象、数组、字符串、数字、布尔与 null。 */
    static final class Json {
        static final int NUL = 0, BOOL = 1, NUM = 2, STR = 3, ARR = 4, OBJ = 5;
        int kind = NUL;
        boolean bool;
        double num;
        String str = "";
        List<Json> arr;
        Map<String, Json> obj;

        Json get(String key) {
            if (obj == null || !obj.containsKey(key)) return new Json();
            return obj.get(key);
        }

        static Json parse(String s) {
            Parser p = new Parser(s);
            Json v = p.value();
            p.ws();
            if (!p.eof()) throw new RuntimeException("JSON 末尾有多余内容");
            return v;
        }

        static final class Parser {
            final String s;
            int i = 0;

            Parser(String s) { this.s = s; }

            void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
            boolean eof() { return i >= s.length(); }

            Json value() {
                ws();
                if (eof()) throw new RuntimeException("JSON 为空");
                char c = s.charAt(i);
                if (c == '{') return object();
                if (c == '[') return array();
                if (c == '"') return string();
                if (s.startsWith("true", i)) { i += 4; Json j = new Json(); j.kind = BOOL; j.bool = true; return j; }
                if (s.startsWith("false", i)) { i += 5; Json j = new Json(); j.kind = BOOL; j.bool = false; return j; }
                if (s.startsWith("null", i)) { i += 4; return new Json(); }
                return number();
            }

            Json object() {
                Json j = new Json();
                j.kind = OBJ;
                j.obj = new LinkedHashMap<String, Json>();
                i++;
                ws();
                if (i < s.length() && s.charAt(i) == '}') { i++; return j; }
                while (true) {
                    String key = string().str;
                    ws();
                    expect(':');
                    j.obj.put(key, value());
                    ws();
                    char c = s.charAt(i++);
                    if (c == '}') break;
                    if (c != ',') throw new RuntimeException("JSON 对象格式错误");
                }
                return j;
            }

            Json array() {
                Json j = new Json();
                j.kind = ARR;
                j.arr = new ArrayList<Json>();
                i++;
                ws();
                if (i < s.length() && s.charAt(i) == ']') { i++; return j; }
                while (true) {
                    j.arr.add(value());
                    ws();
                    char c = s.charAt(i++);
                    if (c == ']') break;
                    if (c != ',') throw new RuntimeException("JSON 数组格式错误");
                }
                return j;
            }

            Json string() {
                ws();
                expect('"');
                StringBuilder sb = new StringBuilder();
                while (i < s.length()) {
                    char c = s.charAt(i++);
                    if (c == '"') break;
                    if (c != '\\') { sb.append(c); continue; }
                    char e = s.charAt(i++);
                    switch (e) {
                        case '"': sb.append('"'); break;
                        case '\\': sb.append('\\'); break;
                        case '/': sb.append('/'); break;
                        case 'b': sb.append('\b'); break;
                        case 'f': sb.append('\f'); break;
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u':
                            sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                            i += 4;
                            break;
                        default: throw new RuntimeException("JSON 转义错误");
                    }
                }
                Json j = new Json();
                j.kind = STR;
                j.str = sb.toString();
                return j;
            }

            Json number() {
                int start = i;
                while (i < s.length() && "-+.eE0123456789".indexOf(s.charAt(i)) >= 0) i++;
                if (start == i) throw new RuntimeException("JSON 数字格式错误");
                Json j = new Json();
                j.kind = NUM;
                j.num = Double.parseDouble(s.substring(start, i));
                return j;
            }

            void expect(char c) {
                ws();
                if (i >= s.length() || s.charAt(i) != c) throw new RuntimeException("JSON 缺少 '" + c + "'");
                i++;
            }
        }

        static List<Object> toList(Json j) {
            List<Object> out = new ArrayList<Object>();
            if (j.kind == ARR && j.arr != null) {
                for (Json x : j.arr) out.add(toObject(x));
            }
            return out;
        }

        static Object toObject(Json j) {
            if (j == null || j.kind == NUL) return null;
            if (j.kind == BOOL) return Boolean.valueOf(j.bool);
            if (j.kind == NUM) return Double.valueOf(j.num);
            if (j.kind == STR) return j.str;
            if (j.kind == ARR) {
                List<Object> list = new ArrayList<Object>();
                if (j.arr != null) for (Json x : j.arr) list.add(toObject(x));
                return list;
            }
            Map<String, Object> map = new LinkedHashMap<String, Object>();
            if (j.obj != null) for (Map.Entry<String, Json> e : j.obj.entrySet()) map.put(e.getKey(), toObject(e.getValue()));
            return map;
        }

        static String write(Object v) {
            StringBuilder sb = new StringBuilder();
            writeValue(sb, v);
            return sb.toString();
        }

        static void writeValue(StringBuilder sb, Object v) {
            if (v == null) { sb.append("null"); return; }
            if (v instanceof String) { sb.append(quote((String) v)); return; }
            if (v instanceof Boolean) { sb.append(((Boolean) v).booleanValue()); return; }
            if (v instanceof Character) { sb.append(quote(String.valueOf(v))); return; }
            if (v instanceof Number) {
                double d = ((Number) v).doubleValue();
                if (d == Math.rint(d) && !Double.isInfinite(d)) sb.append((long) d);
                else sb.append(d);
                return;
            }
            if (v.getClass().isArray()) {
                sb.append('[');
                int n = Array.getLength(v);
                for (int i = 0; i < n; i++) {
                    if (i > 0) sb.append(',');
                    writeValue(sb, Array.get(v, i));
                }
                sb.append(']');
                return;
            }
            if (v instanceof Iterable) {
                sb.append('[');
                boolean first = true;
                for (Object x : (Iterable<?>) v) {
                    if (!first) sb.append(',');
                    first = false;
                    writeValue(sb, x);
                }
                sb.append(']');
                return;
            }
            if (v instanceof Map) {
                sb.append('{');
                boolean first = true;
                for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) {
                    if (!first) sb.append(',');
                    first = false;
                    sb.append(quote(String.valueOf(e.getKey()))).append(':');
                    writeValue(sb, e.getValue());
                }
                sb.append('}');
                return;
            }
            sb.append(quote(String.valueOf(v)));
        }

        static String canonical(String expected) {
            try {
                return write(toObject(parse(expected)));
            } catch (Throwable t) {
                return quote(expected == null ? "" : expected.trim());
            }
        }

        static String quote(String s) {
            StringBuilder sb = new StringBuilder("\"");
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"': sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\n': sb.append("\\n"); break;
                    case '\r': sb.append("\\r"); break;
                    case '\t': sb.append("\\t"); break;
                    default:
                        if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                        else sb.append(c);
                }
            }
            return sb.append('"').toString();
        }
    }

    /** JSON 值 → Java 参数类型。覆盖常见 LeetCode 签名。 */
    static final class Coerce {
        static Object normalize(Object v) {
            return v;
        }

        static Object convert(Object v, Class<?> type, Type generic) {
            if (type == Object.class) return v;
            if (type == String.class) return v == null ? null : String.valueOf(v);
            if (type == int.class || type == Integer.class) return v == null ? Integer.valueOf(0) : Integer.valueOf(((Number) v).intValue());
            if (type == long.class || type == Long.class) return v == null ? Long.valueOf(0L) : Long.valueOf(((Number) v).longValue());
            if (type == double.class || type == Double.class) return v == null ? Double.valueOf(0) : Double.valueOf(((Number) v).doubleValue());
            if (type == float.class || type == Float.class) return v == null ? Float.valueOf(0) : Float.valueOf(((Number) v).floatValue());
            if (type == short.class || type == Short.class) return v == null ? Short.valueOf((short) 0) : Short.valueOf(((Number) v).shortValue());
            if (type == byte.class || type == Byte.class) return v == null ? Byte.valueOf((byte) 0) : Byte.valueOf(((Number) v).byteValue());
            if (type == boolean.class || type == Boolean.class) return v == null ? Boolean.FALSE : (Boolean) v;
            if (type == char.class || type == Character.class) {
                String s = v == null ? "" : String.valueOf(v);
                return Character.valueOf(s.isEmpty() ? ' ' : s.charAt(0));
            }
            if (type.isArray()) {
                List<?> list = v instanceof List ? (List<?>) v : new ArrayList<Object>();
                Class<?> comp = type.getComponentType();
                Object arr = Array.newInstance(comp, list.size());
                for (int i = 0; i < list.size(); i++) Array.set(arr, i, convert(list.get(i), comp, comp));
                return arr;
            }
            if (List.class.isAssignableFrom(type)) {
                Type arg = Object.class;
                if (generic instanceof ParameterizedType) {
                    Type[] args = ((ParameterizedType) generic).getActualTypeArguments();
                    if (args.length > 0) arg = args[0];
                }
                Class<?> raw = rawType(arg);
                List<Object> out = new ArrayList<Object>();
                if (v instanceof List) for (Object x : (List<?>) v) out.add(convert(x, raw, arg));
                return out;
            }
            return v;
        }

        static Class<?> rawType(Type t) {
            if (t instanceof Class) return (Class<?>) t;
            if (t instanceof ParameterizedType) return (Class<?>) ((ParameterizedType) t).getRawType();
            return Object.class;
        }
    }
}

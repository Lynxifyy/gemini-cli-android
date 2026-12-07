// Rustbucket C++ native helper.
//
// The Rust brain owns planning and reasoning. This small companion owns the
// hot path: workspace indexing, token search, symbol extraction, and diffs.

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <future>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

static const std::set<std::string> kSkip = {
    ".git", ".gemini", ".gradle", ".idea", ".openhands", ".kotlin",
    ".cache", ".venv", "build", "bundle", "coverage", "dist", "node_modules",
    "out", "target",
};

struct File {
    fs::path path;
    std::string rel;
    std::uintmax_t size = 0;
    std::string text;
};

static std::string lower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return value;
}

static std::string json(const std::string &value) {
    std::string out;
    out.reserve(value.size() + 8);
    for (char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 32) {
                    char buffer[8];
                    std::snprintf(buffer, sizeof(buffer), "\\u%04x", static_cast<unsigned char>(c));
                    out += buffer;
                } else {
                    out += c;
                }
        }
    }
    return out;
}

static std::vector<std::string> tokens(const std::string &value) {
    std::vector<std::string> out;
    std::string current;
    for (unsigned char c : value) {
        if (std::isalnum(c) || c == '_') {
            current += static_cast<char>(std::tolower(c));
        } else if (!current.empty()) {
            if (current.size() > 1) out.push_back(current);
            current.clear();
        }
    }
    if (current.size() > 1) out.push_back(current);
    std::sort(out.begin(), out.end());
    out.erase(std::unique(out.begin(), out.end()), out.end());
    return out;
}

static bool textual(const std::string &extension) {
    static const std::set<std::string> extensions = {
        "c", "cc", "cpp", "cs", "css", "go", "gradle", "h", "hpp", "html",
        "java", "js", "json", "kt", "kts", "md", "mjs", "php", "properties",
        "py", "rb", "rs", "sh", "sql", "swift", "toml", "ts", "tsx", "txt",
        "xml", "yaml", "yml",
    };
    return extensions.count(extension) > 0;
}

static std::string extension(const fs::path &path) {
    std::string value = path.extension().string();
    if (!value.empty() && value[0] == '.') value.erase(0, 1);
    return lower(value);
}

static std::vector<File> scan(const fs::path &root, std::size_t maxFiles = 20000) {
    std::vector<File> files;
    std::error_code error;
    for (fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, error), end;
         it != end && !error && files.size() < maxFiles; it.increment(error)) {
        const fs::path &path = it->path();
        if (it->is_directory(error)) {
            if (kSkip.count(path.filename().string())) it.disable_recursion_pending();
            continue;
        }
        if (!it->is_regular_file(error)) continue;
        if (!textual(extension(path))) continue;
        std::uintmax_t size = it->file_size(error);
        if (error || size > 2 * 1024 * 1024) continue;
        std::ifstream stream(path, std::ios::binary);
        if (!stream) continue;
        std::string content((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
        if (content.find('\0') != std::string::npos) continue;
        files.push_back({path, fs::relative(path, root).generic_string(), size, std::move(content)});
    }
    std::sort(files.begin(), files.end(), [](const File &a, const File &b) { return a.rel < b.rel; });
    return files;
}

static std::string language(const std::string &ext) {
    if (ext == "rs") return "Rust";
    if (ext == "kt" || ext == "kts") return "Kotlin";
    if (ext == "java") return "Java";
    if (ext == "js" || ext == "mjs") return "JavaScript";
    if (ext == "ts" || ext == "tsx") return "TypeScript";
    if (ext == "py") return "Python";
    if (ext == "go") return "Go";
    if (ext == "c" || ext == "h") return "C";
    if (ext == "cpp" || ext == "cc" || ext == "hpp") return "C++";
    if (ext == "cs") return "C#";
    if (ext == "md") return "Markdown";
    if (ext == "json") return "JSON";
    return "Other";
}

static std::string summary(const std::vector<File> &files) {
    std::map<std::string, std::size_t> languages;
    std::uintmax_t bytes = 0;
    std::size_t lines = 0;
    for (const auto &file : files) {
        languages[language(extension(file.path))]++;
        bytes += file.size;
        lines += static_cast<std::size_t>(std::count(file.text.begin(), file.text.end(), '\n')) + 1;
    }
    std::vector<std::pair<std::size_t, std::string>> ordered;
    for (const auto &[name, count] : languages) ordered.emplace_back(count, name);
    std::sort(ordered.rbegin(), ordered.rend());
    std::ostringstream out;
    out << "C++ native index: " << files.size() << " files, " << lines << " lines, " << bytes << " bytes.";
    if (!ordered.empty()) {
        out << " Languages:";
        for (const auto &[count, name] : ordered) out << " " << name << "=" << count;
    }
    return out.str();
}

struct Hit {
    std::string path;
    std::size_t line = 1;
    std::string snippet;
    std::size_t score = 0;
};

static std::vector<Hit> search(const std::vector<File> &files, const std::string &query, std::size_t limit) {
    std::vector<std::string> needles = tokens(query);
    if (needles.empty()) return {};
    const std::string phrase = lower(query);
    std::vector<Hit> hits;
    for (const auto &file : files) {
        const std::string body = lower(file.text);
        std::size_t score = 0;
        for (const auto &needle : needles) {
            std::size_t at = body.find(needle);
            std::size_t count = 0;
            while (at != std::string::npos && count < 40) {
                score++;
                count++;
                at = body.find(needle, at + needle.size());
            }
            if (lower(file.rel).find(needle) != std::string::npos) score += 8;
        }
        if (score == 0) continue;
        std::size_t offset = body.find(phrase);
        std::size_t line = 1;
        if (offset != std::string::npos) {
            line += static_cast<std::size_t>(std::count(body.begin(), body.begin() + static_cast<std::ptrdiff_t>(offset), '\n'));
            score += 12;
        }
        std::istringstream lines(file.text);
        std::string text;
        for (std::size_t current = 1; current <= line && std::getline(lines, text); current++) {
        }
        if (text.empty() && !file.text.empty()) text = file.text.substr(0, 240);
        if (text.size() > 240) text.resize(240);
        hits.push_back({file.rel, line, text, score});
    }
    std::sort(hits.begin(), hits.end(), [](const Hit &a, const Hit &b) {
        if (a.score != b.score) return a.score > b.score;
        return a.path < b.path;
    });
    if (hits.size() > limit) hits.resize(limit);
    return hits;
}

static std::string symbol_name(const std::string &line) {
    std::size_t start = line.find_first_not_of(" \t");
    if (start == std::string::npos) return {};
    static const std::vector<std::string> keywords = {
        "pub fn ", "fn ", "class ", "interface ", "object ", "struct ", "enum ",
        "trait ", "impl ", "fun ", "function ", "def ", "const ", "let ", "var ",
        "type ", "export class ",
    };
    for (const auto &keyword : keywords) {
        if (line.compare(start, keyword.size(), keyword) == 0) {
            std::size_t at = start + keyword.size();
            std::string name;
            while (at < line.size() && (std::isalnum(static_cast<unsigned char>(line[at])) || line[at] == '_' || line[at] == '$')) {
                name += line[at++];
            }
            return name;
        }
    }
    return {};
}

static std::vector<std::pair<std::size_t, std::string>> symbols(const std::string &text) {
    std::vector<std::pair<std::size_t, std::string>> out;
    std::istringstream stream(text);
    std::string line;
    std::size_t number = 0;
    while (std::getline(stream, line)) {
        number++;
        std::string name = symbol_name(line);
        if (!name.empty()) out.emplace_back(number, name);
    }
    return out;
}

static std::string arg_value(int argc, char **argv, const std::string &name) {
    for (int i = 1; i + 1 < argc; i++) {
        if (argv[i] == name) return argv[i + 1];
    }
    return {};
}

static bool flag(int argc, char **argv, const std::string &name) {
    for (int i = 1; i < argc; i++) if (argv[i] == name) return true;
    return false;
}

static std::string diff_files(const fs::path &a, const fs::path &b) {
    std::ifstream left(a), right(b);
    std::vector<std::string> x, y;
    for (std::string line; std::getline(left, line);) x.push_back(line);
    for (std::string line; std::getline(right, line);) y.push_back(line);
    std::ostringstream out;
    const std::size_t limit = 2000;
    std::size_t n = std::min(x.size(), limit), m = std::min(y.size(), limit);
    std::vector<std::vector<int>> dp(n + 1, std::vector<int>(m + 1));
    for (std::size_t i = n; i-- > 0;) {
        for (std::size_t j = m; j-- > 0;) {
            dp[i][j] = x[i] == y[j] ? dp[i + 1][j + 1] + 1 : std::max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    std::size_t i = 0, j = 0;
    while (i < n && j < m) {
        if (x[i] == y[j]) {
            out << " " << x[i] << "\n";
            i++;
            j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            out << "-" << x[i++] << "\n";
        } else {
            out << "+" << y[j++] << "\n";
        }
    }
    while (i < n) out << "-" << x[i++] << "\n";
    while (j < m) out << "+" << y[j++] << "\n";
    return out.str();
}

static std::string subagent(const std::vector<File> &files, const std::string &role) {
    std::ostringstream out;
    out << role << ": ";
    if (role == "index") {
        out << summary(files);
    } else if (role == "symbols") {
        std::size_t count = 0;
        for (const auto &file : files) count += symbols(file.text).size();
        out << count << " symbols across " << files.size() << " files.";
    } else if (role == "search") {
        auto hits = search(files, "TODO error unsafe panic", 20);
        out << hits.size() << " high-signal matches.";
        for (const auto &hit : hits) out << "\n  " << hit.path << ":" << hit.line << ": " << hit.snippet;
    } else if (role == "security") {
        static const std::vector<std::string> needles = {
            "password", "api_key", "secret", "token", "eval(", "exec(", "system(", "strcpy(", "gets("};
        std::size_t count = 0;
        for (const auto &file : files) {
            const std::string body = lower(file.text);
            for (const auto &needle : needles) if (body.find(needle) != std::string::npos) count++;
        }
        out << count << " security-pattern hits; verify assignments before treating them as secrets.";
    } else if (role == "performance") {
        std::vector<std::pair<std::size_t, std::string>> large;
        for (const auto &file : files) large.emplace_back(file.text.size(), file.rel);
        std::sort(large.rbegin(), large.rend());
        out << "largest files:";
        for (std::size_t i = 0; i < std::min<std::size_t>(5, large.size()); i++)
            out << "\n  " << large[i].second << " (" << large[i].first << " bytes)";
    } else if (role == "tests") {
        std::size_t tests = 0;
        for (const auto &file : files) if (lower(file.rel).find("test") != std::string::npos) tests++;
        out << tests << " test files for " << files.size() << " files.";
    } else if (role == "docs") {
        std::size_t docs = 0;
        for (const auto &file : files) if (extension(file.path) == "md") docs++;
        out << docs << " Markdown documents.";
    } else if (role == "build") {
        std::size_t manifests = 0;
        for (const auto &file : files) {
            const std::string name = lower(file.path.filename().string());
            if (name == "package.json" || name == "cargo.toml" || name == "build.gradle" ||
                name == "androidmanifest.xml" || name == "makefile" || name == "cmakelists.txt")
                manifests++;
        }
        out << manifests << " build/manifest files.";
    } else if (role == "data") {
        std::size_t json = 0;
        for (const auto &file : files) if (extension(file.path) == "json") json++;
        out << json << " JSON data files; check parse failures and schema drift.";
    } else if (role == "review") {
        std::size_t findings = 0;
        for (const auto &file : files) {
            const std::string body = lower(file.text);
            for (const auto &needle : {"unwrap(", "expect(", "!!", "lateinit", "catch {}", "innerhtml"})
                if (body.find(needle) != std::string::npos) findings++;
        }
        out << findings << " risky-pattern hits; confirm each with a build or test.";
    } else {
        out << "workspace scanned.";
    }
    return out.str();
}

int main(int argc, char **argv) {
    const std::string command = argc > 1 ? argv[1] : "help";
    const std::string workspace = arg_value(argc, argv, "--workspace");
    const fs::path root = fs::path(workspace.empty()
                                        ? (std::getenv("AGENT_CWD") ? std::getenv("AGENT_CWD") : ".")
                                        : workspace);
    if (command == "index" || command == "metrics") {
        auto files = scan(root);
        if (flag(argc, argv, "--json")) {
            std::cout << "{\"files\":" << files.size() << ",\"native\":\"cpp\"}" << std::endl;
        } else {
            std::cout << summary(files) << std::endl;
        }
        return 0;
    }
    if (command == "search") {
        const std::string query = arg_value(argc, argv, "--query");
        const std::size_t limit = arg_value(argc, argv, "--limit").empty()
                                      ? 30
                                      : std::max<std::size_t>(1, std::stoul(arg_value(argc, argv, "--limit")));
        auto hits = search(scan(root), query, limit);
        if (flag(argc, argv, "--json")) {
            std::cout << "[";
            for (std::size_t i = 0; i < hits.size(); i++) {
                if (i) std::cout << ",";
                std::cout << "{\"path\":\"" << json(hits[i].path) << "\",\"line\":" << hits[i].line
                          << ",\"snippet\":\"" << json(hits[i].snippet) << "\",\"score\":" << hits[i].score << "}";
            }
            std::cout << "]" << std::endl;
        } else {
            for (const auto &hit : hits) std::cout << hit.path << ":" << hit.line << ": " << hit.snippet << "\n";
        }
        return 0;
    }
    if (command == "symbols") {
        const std::string query = lower(arg_value(argc, argv, "--query"));
        const std::size_t limit = arg_value(argc, argv, "--limit").empty()
                                      ? 80
                                      : std::max<std::size_t>(1, std::stoul(arg_value(argc, argv, "--limit")));
        std::cout << (flag(argc, argv, "--json") ? "[" : "");
        bool first = true;
        std::size_t found = 0;
        for (const auto &file : scan(root)) {
            for (const auto &[line, name] : symbols(file.text)) {
                if (!query.empty() && lower(name).find(query) == std::string::npos) continue;
                if (flag(argc, argv, "--json")) {
                    if (!first) std::cout << ",";
                    std::cout << "{\"path\":\"" << json(file.rel) << "\",\"line\":" << line << ",\"name\":\"" << json(name) << "\"}";
                } else {
                    std::cout << file.rel << ":" << line << ": " << name << "\n";
                }
                first = false;
                if (++found >= limit) break;
            }
            if (found >= limit) break;
        }
        if (flag(argc, argv, "--json")) std::cout << "]";
        std::cout << std::endl;
        return 0;
    }
    if (command == "diff") {
        std::cout << diff_files(arg_value(argc, argv, "--a"), arg_value(argc, argv, "--b"));
        return 0;
    }
    if (command == "tokens") {
        for (const auto &token : tokens(arg_value(argc, argv, "--text"))) std::cout << token << "\n";
        return 0;
    }
    if (command == "subagents") {
        const auto files = scan(root);
        const std::vector<std::string> roles = {
            "index", "symbols", "search", "security", "performance",
            "tests", "docs", "build", "data", "review"};
        std::vector<std::future<std::string>> jobs;
        for (const auto &role : roles) {
            jobs.push_back(std::async(std::launch::async, [&files, role] {
                return subagent(files, role);
            }));
        }
        std::cout << "Rustbucket C++ sub-agents: " << jobs.size() << "/10 spawned.\n";
        for (std::size_t i = 0; i < jobs.size(); i++) {
            std::cout << "\n## " << roles[i] << "\n" << jobs[i].get() << "\n";
        }
        return 0;
    }
    std::cout << "rustbucket-cpp 0.2.0\n"
              << "usage:\n"
              << "  rustbucket-cpp index [--workspace DIR] [--json]\n"
              << "  rustbucket-cpp search --query TEXT [--limit N] [--json]\n"
              << "  rustbucket-cpp symbols --query TEXT [--limit N] [--json]\n"
              << "  rustbucket-cpp diff --a FILE --b FILE\n"
              << "  rustbucket-cpp tokens --text TEXT\n";
    return 0;
}

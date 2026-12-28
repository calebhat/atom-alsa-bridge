/*
 * atom-alsa-bridge.c
 *
 * Ultra-low-latency Linux ALSA Sequencer bridge for the PreSonus ATOM
 * pad controller.
 *
 * Subscribes passively using ALSA Sequencer multi-subscriber routing so it
 * can coexist alongside a DAW or an optional encoder smoother daemon:
 *   - Listens to the physical "ATOM" port for all 16 pad notes (36..51)
 *     and hardware buttons.
 *   - Listens to an optional debounced encoder port ("ATOM-Smoother:daw-side"
 *     by default, falling back to raw physical "ATOM" encoders on CC 14..17).
 *   - Sends Native-Mode RGB pad LED messages (Ch 0=enable, Ch 1/2/3=R/G/B),
 *     button CC LED states, and Native-Mode toggles directly to physical "ATOM"
 *     when commanded on stdin.
 *
 * Stdout protocol (JSON lines):
 *   {"type":"status","connected":true,"smoothed":true,"atom":"40:0"}
 *   {"type":"pad","index":0,"note":36,"vel":100,"pressed":true}
 *   {"type":"knob","index":0,"cc":14,"delta":1}
 *   {"type":"button","cc":26,"value":127}
 *
 * Stdin commands (line-delimited):
 *   LED <idx 0..15> <on 0|127> <r 0..127> <g 0..127> <b 0..127>
 *   CCLED <cc 0..127> <val 0..127>
 *   NATIVE <0|1>
 *   MODE <controller|drums|drum|pass|instrument>
 *
 * Build:
 *   make
 *   # or: gcc -O2 -Wall -Wextra -o atom-alsa-bridge src/atom-alsa-bridge.c -lasound
 */

#define _DEFAULT_SOURCE

#include <alloca.h>
#include <alsa/asoundlib.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define ATOM_BRIDGE_VERSION "1.0.0"

#define PAD_NOTE_START 36
#define PAD_NOTE_END   51
#define KNOB_CC_START  14
#define KNOB_CC_END    17

typedef struct {
    const char *client_name;
    const char *atom_client;
    const char *smoother_client;
    const char *smoother_port;
    const char *virmidi_client;
    const char *virmidi_port;
    bool dry_run;
} bridge_config_t;

static volatile sig_atomic_t g_running = 1;
static bool g_controller_mode = true;
static bool g_routing_dirty = true;

static void handle_sig(int sig) {
    (void)sig;
    g_running = 0;
}

static void print_usage(FILE *out, const char *prog) {
    fprintf(out,
            "Usage: %s [OPTIONS]\n"
            "\n"
            "ALSA Sequencer JSON-lines bridge for the PreSonus ATOM controller.\n"
            "\n"
            "Options:\n"
            "  --client-name NAME      ALSA sequencer client name (default: atom-alsa-bridge)\n"
            "  --atom-client SUBSTR    Physical ATOM client substring (default: ATOM)\n"
            "  --smoother-client SUB   Optional encoder smoother client (default: ATOM-Smoother)\n"
            "  --smoother-port SUB     Optional encoder smoother port (default: daw-side)\n"
            "  --virmidi-client SUB    Optional VirMIDI client for MODE routing\n"
            "                          (default: \"Virtual Raw MIDI 0-0\"; empty to disable)\n"
            "  --virmidi-port SUB      Optional VirMIDI port (default: \"VirMIDI 0-0\")\n"
            "  --dry-run               Run without opening ALSA sequencer (for protocol testing)\n"
            "  -V, --version           Print version and exit\n"
            "  -h, --help              Show this help and exit\n"
            "\n"
            "Stdout JSON-lines events:\n"
            "  {\"type\":\"status\",\"connected\":true,\"smoothed\":false,\"atom\":\"24:0\"}\n"
            "  {\"type\":\"pad\",\"index\":0,\"note\":36,\"vel\":100,\"pressed\":true}\n"
            "  {\"type\":\"knob\",\"index\":0,\"cc\":14,\"delta\":1}\n"
            "  {\"type\":\"button\",\"cc\":26,\"value\":127}\n"
            "\n"
            "Stdin commands:\n"
            "  LED <idx 0..15> <on 0|127> <r 0..127> <g 0..127> <b 0..127>\n"
            "  CCLED <cc 0..127> <val 0..127>\n"
            "  NATIVE <0|1>\n"
            "  MODE <controller|drums|drum|pass|instrument>\n",
            prog);
}

static int parse_args(int argc, char **argv, bridge_config_t *cfg) {
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "-h") == 0 || strcmp(argv[i], "--help") == 0) {
            print_usage(stdout, argv[0]);
            return 1;
        }
        if (strcmp(argv[i], "-V") == 0 || strcmp(argv[i], "--version") == 0) {
            printf("atom-alsa-bridge %s\n", ATOM_BRIDGE_VERSION);
            return 1;
        }
        if (strcmp(argv[i], "--dry-run") == 0) {
            cfg->dry_run = true;
            continue;
        }
        if (strcmp(argv[i], "--client-name") == 0 && i + 1 < argc) {
            cfg->client_name = argv[++i];
            continue;
        }
        if (strcmp(argv[i], "--atom-client") == 0 && i + 1 < argc) {
            cfg->atom_client = argv[++i];
            continue;
        }
        if (strcmp(argv[i], "--smoother-client") == 0 && i + 1 < argc) {
            cfg->smoother_client = argv[++i];
            continue;
        }
        if (strcmp(argv[i], "--smoother-port") == 0 && i + 1 < argc) {
            cfg->smoother_port = argv[++i];
            continue;
        }
        if (strcmp(argv[i], "--virmidi-client") == 0 && i + 1 < argc) {
            cfg->virmidi_client = argv[++i];
            continue;
        }
        if (strcmp(argv[i], "--virmidi-port") == 0 && i + 1 < argc) {
            cfg->virmidi_port = argv[++i];
            continue;
        }
        fprintf(stderr, "atom-alsa-bridge: unknown or incomplete option: %s\n", argv[i]);
        fprintf(stderr, "Try '%s --help' for usage.\n", argv[0]);
        return -1;
    }
    return 0;
}

static int64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static int clamp_midi(int v) {
    if (v < 0) return 0;
    if (v > 127) return 127;
    return v;
}

static bool client_exists(snd_seq_t *seq, int client) {
    if (client < 0) return false;
    snd_seq_client_info_t *cinfo;
    snd_seq_client_info_alloca(&cinfo);
    return snd_seq_get_any_client_info(seq, client, cinfo) == 0;
}

static bool find_port_exact(snd_seq_t *seq, const char *client_sub, const char *port_sub,
                            int my_client, const char *exclude_sub, int *out_c, int *out_p) {
    if (!client_sub || client_sub[0] == '\0') return false;

    snd_seq_client_info_t *cinfo;
    snd_seq_port_info_t *pinfo;
    snd_seq_client_info_alloca(&cinfo);
    snd_seq_port_info_alloca(&pinfo);

    snd_seq_client_info_set_client(cinfo, -1);
    while (snd_seq_query_next_client(seq, cinfo) >= 0) {
        int cid = snd_seq_client_info_get_client(cinfo);
        if (cid == my_client || cid == 0) continue;
        const char *cname = snd_seq_client_info_get_name(cinfo);
        if (!cname || strstr(cname, client_sub) == NULL) continue;
        if (exclude_sub && exclude_sub[0] != '\0' && strstr(cname, exclude_sub) != NULL) continue;

        snd_seq_port_info_set_client(pinfo, cid);
        snd_seq_port_info_set_port(pinfo, -1);
        while (snd_seq_query_next_port(seq, pinfo) >= 0) {
            const char *pname = snd_seq_port_info_get_name(pinfo);
            if (port_sub && port_sub[0] != '\0' && (!pname || strstr(pname, port_sub) == NULL)) {
                continue;
            }
            unsigned int caps = snd_seq_port_info_get_capability(pinfo);
            if (caps & (SND_SEQ_PORT_CAP_READ | SND_SEQ_PORT_CAP_SUBS_READ)) {
                *out_c = cid;
                *out_p = snd_seq_port_info_get_port(pinfo);
                return true;
            }
        }
    }
    return false;
}

static void send_note(snd_seq_t *seq, int port_out, int ch, int note, int vel) {
    if (!seq || port_out < 0) return;
    snd_seq_event_t ev;
    snd_seq_ev_clear(&ev);
    snd_seq_ev_set_source(&ev, port_out);
    snd_seq_ev_set_subs(&ev);
    snd_seq_ev_set_direct(&ev);
    snd_seq_ev_set_noteon(&ev, ch, note, vel);
    snd_seq_event_output_direct(seq, &ev);
}

static void send_cc(snd_seq_t *seq, int port_out, int ch, int cc, int val) {
    if (!seq || port_out < 0) return;
    snd_seq_event_t ev;
    snd_seq_ev_clear(&ev);
    snd_seq_ev_set_source(&ev, port_out);
    snd_seq_ev_set_subs(&ev);
    snd_seq_ev_set_direct(&ev);
    snd_seq_ev_set_controller(&ev, ch, cc, val);
    snd_seq_event_output_direct(seq, &ev);
}

static bool find_write_port(snd_seq_t *seq, const char *client_sub, const char *port_sub,
                            int my_client, int *out_c, int *out_p) {
    if (!client_sub || client_sub[0] == '\0') return false;

    snd_seq_client_info_t *cinfo;
    snd_seq_port_info_t *pinfo;
    snd_seq_client_info_alloca(&cinfo);
    snd_seq_port_info_alloca(&pinfo);

    snd_seq_client_info_set_client(cinfo, -1);
    while (snd_seq_query_next_client(seq, cinfo) >= 0) {
        int cid = snd_seq_client_info_get_client(cinfo);
        if (cid == my_client || cid == 0) continue;
        const char *cname = snd_seq_client_info_get_name(cinfo);
        if (!cname || strstr(cname, client_sub) == NULL) continue;

        snd_seq_port_info_set_client(pinfo, cid);
        snd_seq_port_info_set_port(pinfo, -1);
        while (snd_seq_query_next_port(seq, pinfo) >= 0) {
            const char *pname = snd_seq_port_info_get_name(pinfo);
            if (port_sub && port_sub[0] != '\0' && (!pname || strstr(pname, port_sub) == NULL)) {
                continue;
            }
            unsigned int caps = snd_seq_port_info_get_capability(pinfo);
            if (caps & (SND_SEQ_PORT_CAP_WRITE | SND_SEQ_PORT_CAP_SUBS_WRITE)) {
                *out_c = cid;
                *out_p = snd_seq_port_info_get_port(pinfo);
                return true;
            }
        }
    }
    return false;
}

static void set_seq_sub(snd_seq_t *seq, int src_c, int src_p, int dst_c, int dst_p, bool enable) {
    if (!seq || src_c < 0 || src_p < 0 || dst_c < 0 || dst_p < 0) return;
    snd_seq_addr_t sender, dest;
    sender.client = (unsigned char)src_c;
    sender.port = (unsigned char)src_p;
    dest.client = (unsigned char)dst_c;
    dest.port = (unsigned char)dst_p;

    snd_seq_port_subscribe_t *sub;
    snd_seq_port_subscribe_alloca(&sub);
    snd_seq_port_subscribe_set_sender(sub, &sender);
    snd_seq_port_subscribe_set_dest(sub, &dest);

    int err = enable ? snd_seq_subscribe_port(seq, sub) : snd_seq_unsubscribe_port(seq, sub);
    if (err < 0 && err != -EBUSY && err != -ENOENT) {
        fprintf(stderr, "atom-alsa-bridge: %s %d:%d -> %d:%d failed: %s\n",
                enable ? "subscribe" : "unsubscribe",
                src_c, src_p, dst_c, dst_p, snd_strerror(err));
    }
}

static void sync_virmidi_routing(snd_seq_t *seq, const bridge_config_t *cfg, int my_client,
                                 int port_daw, int sm_c, int sm_p, bool controller_mode) {
    if (!seq || port_daw < 0 || !cfg->virmidi_client || cfg->virmidi_client[0] == '\0') {
        return;
    }
    int vm_c = -1, vm_p = -1;
    if (!find_write_port(seq, cfg->virmidi_client, cfg->virmidi_port, my_client, &vm_c, &vm_p)) {
        return;
    }
    if (controller_mode) {
        if (sm_c >= 0 && sm_p >= 0) {
            set_seq_sub(seq, sm_c, sm_p, vm_c, vm_p, false);
        }
        set_seq_sub(seq, my_client, port_daw, vm_c, vm_p, true);
    } else {
        set_seq_sub(seq, my_client, port_daw, vm_c, vm_p, false);
        if (sm_c >= 0 && sm_p >= 0) {
            set_seq_sub(seq, sm_c, sm_p, vm_c, vm_p, true);
        }
    }
}

static void handle_stdin_line(snd_seq_t *seq, int port_led, bool atom_ok, const char *line) {
    char mode_str[16];
    if (sscanf(line, "MODE %15s", mode_str) == 1) {
        bool next_controller = (strcmp(mode_str, "drums") != 0 && strcmp(mode_str, "drum") != 0 &&
                                strcmp(mode_str, "pass") != 0 && strcmp(mode_str, "instrument") != 0);
        if (next_controller != g_controller_mode) {
            g_controller_mode = next_controller;
            g_routing_dirty = true;
        }
        return;
    }
    if (!atom_ok || !seq) return;

    int idx, on, r, g, b;
    if (sscanf(line, "LED %d %d %d %d %d", &idx, &on, &r, &g, &b) == 5) {
        if (idx < 0 || idx > 15) return;
        int note = PAD_NOTE_START + idx;
        on = clamp_midi(on);
        r = clamp_midi(r);
        g = clamp_midi(g);
        b = clamp_midi(b);
        if (on == 0) {
            send_note(seq, port_led, 0, note, 0);
            send_note(seq, port_led, 1, note, 0);
            send_note(seq, port_led, 2, note, 0);
            send_note(seq, port_led, 3, note, 0);
        } else {
            send_note(seq, port_led, 0, note, 127);
            send_note(seq, port_led, 1, note, r);
            send_note(seq, port_led, 2, note, g);
            send_note(seq, port_led, 3, note, b);
        }
        return;
    }

    int cc, val;
    if (sscanf(line, "CCLED %d %d", &cc, &val) == 2) {
        if (cc >= 0 && cc <= 127) {
            send_cc(seq, port_led, 0, cc, clamp_midi(val));
        }
        return;
    }

    int nat;
    if (sscanf(line, "NATIVE %d", &nat) == 1) {
        send_note(seq, port_led, 15, 0, nat ? 127 : 0);
    }
}

static int run_dry_loop(void) {
    printf("{\"type\":\"status\",\"connected\":false,\"smoothed\":false,\"atom\":\"-1:-1\"}\n");
    fflush(stdout);

    struct pollfd pfd;
    pfd.fd = STDIN_FILENO;
    pfd.events = POLLIN;

    char stdin_buf[4096];
    size_t stdin_len = 0;

    while (g_running) {
        int ret = poll(&pfd, 1, 80);
        if (ret < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (ret == 0) continue;

        if (pfd.revents & (POLLIN | POLLHUP | POLLERR | POLLNVAL)) {
            char tmp[1024];
            ssize_t n = read(STDIN_FILENO, tmp, sizeof(tmp));
            if (n == 0) {
                break;
            }
            if (n < 0) {
                if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) continue;
                break;
            }
            for (ssize_t i = 0; i < n; i++) {
                if (tmp[i] == '\n' || stdin_len >= sizeof(stdin_buf) - 1) {
                    stdin_buf[stdin_len] = '\0';
                    if (stdin_len > 0) {
                        handle_stdin_line(NULL, -1, false, stdin_buf);
                    }
                    stdin_len = 0;
                } else if (tmp[i] != '\r') {
                    stdin_buf[stdin_len++] = tmp[i];
                }
            }
        }
    }
    return 0;
}

int main(int argc, char **argv) {
    bridge_config_t cfg = {
        .client_name = "atom-alsa-bridge",
        .atom_client = "ATOM",
        .smoother_client = "ATOM-Smoother",
        .smoother_port = "daw-side",
        .virmidi_client = "Virtual Raw MIDI 0-0",
        .virmidi_port = "VirMIDI 0-0",
        .dry_run = false,
    };

    int arg_rc = parse_args(argc, argv, &cfg);
    if (arg_rc > 0) return 0;
    if (arg_rc < 0) return 2;

    signal(SIGINT, handle_sig);
    signal(SIGTERM, handle_sig);
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, NULL, _IOLBF, 0);

    int stdin_flags = fcntl(STDIN_FILENO, F_GETFL, 0);
    if (stdin_flags >= 0) {
        fcntl(STDIN_FILENO, F_SETFL, stdin_flags | O_NONBLOCK);
    }

    if (cfg.dry_run) {
        return run_dry_loop();
    }

    snd_seq_t *seq = NULL;
    int open_err = snd_seq_open(&seq, "default", SND_SEQ_OPEN_DUPLEX, SND_SEQ_NONBLOCK);
    if (open_err < 0) {
        fprintf(stderr, "atom-alsa-bridge: failed to open ALSA sequencer: %s\n",
                snd_strerror(open_err));
        return 1;
    }
    snd_seq_set_client_name(seq, cfg.client_name);
    int my_client = snd_seq_client_id(seq);

    int port_raw = snd_seq_create_simple_port(
        seq, "atom-raw-in",
        SND_SEQ_PORT_CAP_WRITE | SND_SEQ_PORT_CAP_SUBS_WRITE,
        SND_SEQ_PORT_TYPE_MIDI_GENERIC | SND_SEQ_PORT_TYPE_APPLICATION);

    int port_smooth = snd_seq_create_simple_port(
        seq, "atom-smooth-in",
        SND_SEQ_PORT_CAP_WRITE | SND_SEQ_PORT_CAP_SUBS_WRITE,
        SND_SEQ_PORT_TYPE_MIDI_GENERIC | SND_SEQ_PORT_TYPE_APPLICATION);

    int port_led = snd_seq_create_simple_port(
        seq, "atom-led-out",
        SND_SEQ_PORT_CAP_READ | SND_SEQ_PORT_CAP_SUBS_READ,
        SND_SEQ_PORT_TYPE_MIDI_GENERIC | SND_SEQ_PORT_TYPE_APPLICATION);

    int port_daw = snd_seq_create_simple_port(
        seq, "atom-daw-transport",
        SND_SEQ_PORT_CAP_READ | SND_SEQ_PORT_CAP_SUBS_READ,
        SND_SEQ_PORT_TYPE_MIDI_GENERIC | SND_SEQ_PORT_TYPE_APPLICATION);

    if (port_raw < 0 || port_smooth < 0 || port_led < 0 || port_daw < 0) {
        fprintf(stderr, "atom-alsa-bridge: failed to create ALSA sequencer ports\n");
        snd_seq_close(seq);
        return 1;
    }

    int atom_c = -1, atom_p = -1;
    int sm_c = -1, sm_p = -1;
    bool atom_ok = false;
    bool sm_ok = false;
    int64_t last_scan = 0;

    int npfd = snd_seq_poll_descriptors_count(seq, POLLIN);
    struct pollfd *pfd = calloc((size_t)(npfd + 1), sizeof(struct pollfd));
    if (!pfd) {
        fprintf(stderr, "atom-alsa-bridge: out of memory\n");
        snd_seq_close(seq);
        return 1;
    }
    pfd[0].fd = STDIN_FILENO;
    pfd[0].events = POLLIN;
    snd_seq_poll_descriptors(seq, &pfd[1], (unsigned int)npfd, POLLIN);

    char stdin_buf[4096];
    size_t stdin_len = 0;

    /* Emit initial status immediately */
    bool status_emitted = false;

    while (g_running) {
        int64_t now = now_ms();
        if (now - last_scan >= 1000 || !status_emitted) {
            last_scan = now;
            bool changed = !status_emitted;

            if (atom_ok && !client_exists(seq, atom_c)) {
                atom_ok = false;
                atom_c = -1;
                atom_p = -1;
                changed = true;
            }
            if (!atom_ok &&
                find_port_exact(seq, cfg.atom_client, NULL, my_client, "Smoother", &atom_c, &atom_p)) {
                int e1 = snd_seq_connect_from(seq, port_raw, atom_c, atom_p);
                int e2 = snd_seq_connect_to(seq, port_led, atom_c, atom_p);
                if ((e1 == 0 || e1 == -EBUSY) && (e2 == 0 || e2 == -EBUSY)) {
                    atom_ok = true;
                    changed = true;
                }
            }

            if (sm_ok && !client_exists(seq, sm_c)) {
                sm_ok = false;
                sm_c = -1;
                sm_p = -1;
                changed = true;
            }
            if (!sm_ok &&
                find_port_exact(seq, cfg.smoother_client, cfg.smoother_port, my_client, NULL, &sm_c, &sm_p)) {
                int e = snd_seq_connect_from(seq, port_smooth, sm_c, sm_p);
                if (e == 0 || e == -EBUSY) {
                    sm_ok = true;
                    changed = true;
                    g_routing_dirty = true;
                }
            }

            if (g_routing_dirty || changed) {
                sync_virmidi_routing(seq, &cfg, my_client, port_daw,
                                     sm_ok ? sm_c : -1, sm_ok ? sm_p : -1, g_controller_mode);
                g_routing_dirty = false;
            }

            if (changed) {
                status_emitted = true;
                printf("{\"type\":\"status\",\"connected\":%s,\"smoothed\":%s,\"atom\":\"%d:%d\"}\n",
                       atom_ok ? "true" : "false",
                       sm_ok ? "true" : "false",
                       atom_c, atom_p);
                fflush(stdout);
            }
        }

        int ret = poll(pfd, (nfds_t)(npfd + 1), 80);
        if (ret <= 0) continue;

        /* Read LED and routing commands from parent process on stdin */
        if (pfd[0].revents & (POLLIN | POLLHUP | POLLERR | POLLNVAL)) {
            char tmp[1024];
            ssize_t n = read(STDIN_FILENO, tmp, sizeof(tmp));
            if (n == 0) {
                /* Parent closed stdin — exit cleanly */
                break;
            } else if (n < 0) {
                if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) {
                    break;
                }
            } else {
                for (ssize_t i = 0; i < n; i++) {
                    if (tmp[i] == '\n' || stdin_len >= sizeof(stdin_buf) - 1) {
                        stdin_buf[stdin_len] = '\0';
                        if (stdin_len > 0) {
                            handle_stdin_line(seq, port_led, atom_ok, stdin_buf);
                            if (g_routing_dirty) {
                                sync_virmidi_routing(seq, &cfg, my_client, port_daw,
                                                     sm_ok ? sm_c : -1, sm_ok ? sm_p : -1,
                                                     g_controller_mode);
                                g_routing_dirty = false;
                            }
                        }
                        stdin_len = 0;
                    } else if (tmp[i] != '\r') {
                        stdin_buf[stdin_len++] = tmp[i];
                    }
                }
            }
        }

        /* Process ALSA MIDI events */
        snd_seq_event_t *ev = NULL;
        while (snd_seq_event_input(seq, &ev) >= 0 && ev != NULL) {
            if (ev->dest.port == port_raw) {
                if (ev->type == SND_SEQ_EVENT_NOTEON || ev->type == SND_SEQ_EVENT_NOTEOFF) {
                    int note = ev->data.note.note;
                    int vel = (ev->type == SND_SEQ_EVENT_NOTEOFF) ? 0 : ev->data.note.velocity;
                    if (note >= PAD_NOTE_START && note <= PAD_NOTE_END) {
                        int idx = note - PAD_NOTE_START;
                        printf("{\"type\":\"pad\",\"index\":%d,\"note\":%d,\"vel\":%d,\"pressed\":%s}\n",
                               idx, note, vel, vel > 0 ? "true" : "false");
                    }
                } else if (ev->type == SND_SEQ_EVENT_CONTROLLER && ev->data.control.channel == 0) {
                    int cc = ev->data.control.param;
                    int val = ev->data.control.value;
                    if (cc >= KNOB_CC_START && cc <= KNOB_CC_END) {
                        /* Only emit raw knob ticks if smoother daemon isn't connected */
                        if (!sm_ok && val != 0 && val != 64) {
                            int delta = (val < 64) ? val : -(val - 64);
                            printf("{\"type\":\"knob\",\"index\":%d,\"cc\":%d,\"delta\":%d}\n",
                                   cc - KNOB_CC_START, cc, delta);
                        }
                    } else {
                        printf("{\"type\":\"button\",\"cc\":%d,\"value\":%d}\n", cc, val);
                        if (g_controller_mode && port_daw >= 0 && !(cc >= 24 && cc <= 27)) {
                            send_cc(seq, port_daw, ev->data.control.channel, cc, val);
                        }
                    }
                }
            } else if (ev->dest.port == port_smooth) {
                if (ev->type == SND_SEQ_EVENT_CONTROLLER && ev->data.control.channel == 0) {
                    int cc = ev->data.control.param;
                    int val = ev->data.control.value;
                    if (cc >= KNOB_CC_START && cc <= KNOB_CC_END && val != 0 && val != 64) {
                        int delta = (val < 64) ? val : -(val - 64);
                        printf("{\"type\":\"knob\",\"index\":%d,\"cc\":%d,\"delta\":%d}\n",
                               cc - KNOB_CC_START, cc, delta);
                    }
                }
            }
        }
    }

    /* Restore smoother -> VirMIDI routing on clean shutdown */
    sync_virmidi_routing(seq, &cfg, my_client, port_daw,
                         sm_ok ? sm_c : -1, sm_ok ? sm_p : -1, false);

    free(pfd);
    snd_seq_close(seq);
    return 0;
}

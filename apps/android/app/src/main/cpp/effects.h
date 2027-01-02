// The echo, hall and voice tones of Effects.java for the way to a car, where no Java may run. Both make
// the same sound: TrialTest compares them sample by sample.
#pragma once

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <vector>

namespace effects {

struct Echo {
    float level, feedback, seconds, hall, ring;
    bool only, loud;
};
// In the order of Effects.Echo.
constexpr Echo kEchoes[] = {
    {0.0f, 0.0f, 0.16f, 0.0f, 0.0f, false, false},    {0.25f, 0.25f, 0.16f, 0.10f, 1.1f, false, false},
    {0.4f, 0.4f, 0.19f, 0.18f, 1.4f, false, false},   {0.55f, 0.55f, 0.22f, 0.28f, 1.8f, false, false},
    {0.0f, 0.0f, 0.16f, 0.24f, 1.4f, true, false},    {0.0f, 0.0f, 0.16f, 0.90f, 1.6f, true, true},
};
constexpr int kLines[] = {1427, 1693, 1901, 2153, 2381, 2659, 2909, 3221};
constexpr int kSpread[] = {241, 397, 557};
constexpr int kLineCount = 8, kSpreadCount = 3;

class Filter {
public:
    static Filter lowpass(double hz, double rate) { return Filter(hz, rate, false); }
    static Filter highpass(double hz, double rate) { return Filter(hz, rate, true); }
    float next(float x) {
        const float y = b0_ * x + b1_ * x1_ + b2_ * x2_ - a1_ * y1_ - a2_ * y2_;
        x2_ = x1_;
        x1_ = x;
        y2_ = y1_;
        y1_ = std::fabs(y) < 1e-15f ? 0.0f : y;
        return y;
    }

private:
    Filter(double hz, double rate, bool high) {
        const double w = 2 * M_PI * std::min(hz, rate * 0.45) / rate, c = std::cos(w), a = std::sin(w) / (2 * 0.7071), a0 = 1 + a;
        const double b = (high ? 1 + c : 1 - c);
        b0_ = static_cast<float>(b / 2 / a0);
        b1_ = static_cast<float>((high ? -b : b) / a0);
        b2_ = b0_;
        a1_ = static_cast<float>(-2 * c / a0);
        a2_ = static_cast<float>((1 - a) / a0);
    }
    float b0_, b1_, b2_, a1_, a2_, x1_ = 0, x2_ = 0, y1_ = 0, y2_ = 0;
};

class Voice {
public:
    explicit Voice(int rate)
        : ring_(kSize), fade_(static_cast<int>(std::lround(rate * 0.005f))), minLag_(static_cast<int>(std::lround(rate * 0.0025f))),
          maxLag_(static_cast<int>(std::lround(rate * 0.014f))), window_(static_cast<int>(std::lround(rate * 0.01f))), step_(2 * M_PI * 55 / rate) {}

    float next(float sample, float ratio, bool robot) {
        ring_[write_ & kMask] = sample;
        write_ = (write_ + 1) & 0x3fffffff;
        float value = sample;
        if (std::fabs(ratio - 1) > 0.001f) {
            delay_ += 1 - ratio;
            if (fading_ > 0) oldDelay_ += 1 - ratio;
            else if ((ratio > 1 && delay_ < fade_ * std::max(0.0f, ratio - 1) + 4) || (ratio < 1 && delay_ > maxLag_ + 8)) {
                const int direction = ratio > 1 ? 1 : -1;
                const int lag = bestLag(direction);
                oldDelay_ = delay_;
                delay_ += static_cast<float>(direction * lag);
                fading_ = fade_;
            }
            value = at(delay_);
            if (fading_ > 0) {
                const float old = static_cast<float>(fading_) / fade_;
                value = value * (1 - old) + at(std::max(0.0f, oldDelay_)) * old;
                fading_--;
            }
        }
        if (robot) {
            value *= static_cast<float>(std::sin(phase_)) * 1.4f;
            phase_ = std::fmod(phase_ + step_, 2 * M_PI);
        }
        return value;
    }

private:
    static constexpr int kSize = 8192, kMask = kSize - 1;

    float at(float back) const {
        const int whole = static_cast<int>(std::ceil(back));
        const float part = whole - back;
        const int index = write_ - 1 - whole + kSize;
        return ring_[index & kMask] * (1 - part) + ring_[(index + 1) & kMask] * part;
    }
    float score(int end, int lag, int direction, int every) const {
        const int shift = -direction * lag + kSize;
        float product = 0, energy = 1e-9f;
        for (int n = 0; n < window_; n += every) {
            const float a = ring_[(end - n) & kMask], b = ring_[(end - n + shift) & kMask];
            product += a * b;
            energy += b * b;
        }
        return product / std::sqrt(energy);
    }
    int bestLag(int direction) const {
        const int end = write_ - 1 - static_cast<int>(std::floor(delay_ + 0.5f)) + kSize;
        int best = maxLag_;
        float top = score(end, best, direction, 4);
        for (int lag = minLag_; lag < maxLag_; lag += 4) {
            const float value = score(end, lag, direction, 4);
            if (value > top) { top = value; best = lag; }
        }
        const int around = best;
        top = score(end, best, direction, 2);
        for (int lag = std::max(minLag_, around - 3); lag <= std::min(maxLag_, around + 3); lag++) {
            const float value = score(end, lag, direction, 2);
            if (value > top) { top = value; best = lag; }
        }
        return best;
    }

    std::vector<float> ring_;
    int fade_, minLag_, maxLag_, window_;
    double step_;
    int write_ = 0;
    float delay_ = 8, oldDelay_ = 0;
    int fading_ = 0;
    double phase_ = 0;
};

// What is chosen; any thread may change it while the sound runs.
struct Chosen {
    std::atomic<int> echo{0};
    std::atomic<float> ratio{1.0f};
    std::atomic<bool> robot{false};
};

class Effects {
public:
    explicit Effects(int rate)
        : rate_(static_cast<float>(rate)), voice_(rate), repeats_(rate), repeatLow_(Filter::highpass(180, rate)), repeatHigh_(Filter::lowpass(3800, rate)),
          hallLow_(Filter::highpass(200, rate)), hallHigh_(Filter::lowpass(4200, rate)) {
        for (int i = 0; i < kLineCount; i++) lines_[i].assign(std::lround(kLines[i] * rate / 48000.0f), 0.0f);
        for (int i = 0; i < kSpreadCount; i++) spread_[i].assign(std::lround(kSpread[i] * rate / 48000.0f), 0.0f);
    }

    float next(float in, const Chosen &chosen) {
        const int which = std::clamp(chosen.echo.load(std::memory_order_relaxed), 0, 5);
        const float ratio = chosen.ratio.load(std::memory_order_relaxed);
        const bool robot = chosen.robot.load(std::memory_order_relaxed);
        const Echo &wanted = kEchoes[which];
        constexpr float soft = 0.0015f;
        dry_ += ((wanted.only ? 0.0f : 1.0f) - dry_) * soft;
        level_ += (wanted.level - level_) * soft;
        hall_ += (wanted.hall - hall_) * soft;
        feedback_ += (wanted.feedback - feedback_) * soft;
        if (level_ < 1e-3f) seconds_ = wanted.seconds;
        else seconds_ += std::clamp(wanted.seconds - seconds_, -2e-6f, 2e-6f);

        const float sung = voice_.next(in, ratio, robot);
        float out = sung * dry_;
        if (which == 0 && level_ < 1e-4f && hall_ < 1e-4f) return dry_ > 0.999f && ratio == 1 && !robot ? sung : limit(out);

        const int size = static_cast<int>(repeats_.size());
        const float back = seconds_ * rate_;
        const int whole = static_cast<int>(back);
        const float part = back - whole;
        const float old = repeats_[wrap(repeatAt_ - whole, size)] * (1 - part) + repeats_[wrap(repeatAt_ - whole - 1, size)] * part;
        const float repeat = repeatHigh_.next(old);
        repeats_[repeatAt_] = repeatLow_.next(sung) + repeat * feedback_;
        repeatAt_ = (repeatAt_ + 1) % size;
        out += repeat * level_;

        float into = hallHigh_.next(hallLow_.next(sung + repeat * level_));
        if (wanted.loud) {
            loudness_ += (std::fabs(into) - loudness_) * (std::fabs(into) > loudness_ ? 0.01f : 0.00015f);
            into *= std::sqrt(0.1f / std::max(0.02f, loudness_));
        }
        return limit(out + ring(into, wanted.ring > 0 ? wanted.ring : 1.1f) * hall_);
    }

private:
    float ring(float in, float seconds) {
        for (int i = 0; i < kSpreadCount; i++) {
            const float old = spread_[i][spreadAt_[i]], now = in + old * 0.6f;
            spread_[i][spreadAt_[i]] = now;
            spreadAt_[i] = (spreadAt_[i] + 1) % static_cast<int>(spread_[i].size());
            in = old - now * 0.6f;
        }
        float sum = 0;
        for (int i = 0; i < kLineCount; i++) {
            damp_[i] += (lines_[i][lineAt_[i]] - damp_[i]) * 0.7f;
            sum += damp_[i];
        }
        // How much is left after one round: worked out again only when the length of the ringing changes.
        if (seconds != ringing_) {
            ringing_ = seconds;
            for (int i = 0; i < kLineCount; i++) left_[i] = std::exp(-6.9078f * lines_[i].size() / (seconds * rate_));
        }
        float out = 0;
        const float shared = sum * 2.0f / kLineCount;
        for (int i = 0; i < kLineCount; i++) {
            lines_[i][lineAt_[i]] = in + (damp_[i] - shared) * left_[i] + 1e-20f;
            lineAt_[i] = (lineAt_[i] + 1) % static_cast<int>(lines_[i].size());
            out += i % 2 == 0 ? damp_[i] : -damp_[i];
        }
        return out * 0.5f;
    }
    static int wrap(int at, int size) {
        const int index = at % size;
        return index < 0 ? index + size : index;
    }
    static float limit(float value) {
        const float size = std::fabs(value);
        return size <= 0.8f ? value : std::copysign(0.8f + 0.2f * std::tanh((size - 0.8f) / 0.2f), value);
    }

    float rate_;
    Voice voice_;
    std::vector<float> repeats_, lines_[kLineCount], spread_[kSpreadCount];
    int repeatAt_ = 0, lineAt_[kLineCount] = {}, spreadAt_[kSpreadCount] = {};
    Filter repeatLow_, repeatHigh_, hallLow_, hallHigh_;
    float damp_[kLineCount] = {}, left_[kLineCount] = {}, ringing_ = 0;
    float dry_ = 1, level_ = 0, hall_ = 0, feedback_ = 0, seconds_ = 0.16f, loudness_ = 0;
};

}  // namespace effects

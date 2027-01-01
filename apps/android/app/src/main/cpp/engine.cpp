// The fast microphone: phone microphone -> this code -> whatever the phone plays on (car, speaker).
// It never touches the browser. The same path can play known tones and listen for them, so that the
// delay a singer gets is heard, not guessed.
#include <jni.h>
#include <oboe/Oboe.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <memory>
#include <mutex>
#include <vector>

namespace {

class Engine : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    bool start(int32_t inputDevice, bool fast) {
        stop();
        std::lock_guard<std::mutex> lock(mutex_);
        broken_ = false;
        oboe::AudioStreamBuilder out;
        out.setDirection(oboe::Direction::Output)
            ->setPerformanceMode(fast ? oboe::PerformanceMode::LowLatency : oboe::PerformanceMode::None)
            ->setSharingMode(fast ? oboe::SharingMode::Exclusive : oboe::SharingMode::Shared)
            ->setUsage(oboe::Usage::Media)
            ->setContentType(oboe::ContentType::Music)
            ->setFormat(oboe::AudioFormat::Float)
            ->setFormatConversionAllowed(true)
            ->setChannelCount(2)
            ->setChannelConversionAllowed(true)
            ->setDataCallback(this)
            ->setErrorCallback(this);
        if (out.openStream(output_) != oboe::Result::OK) return fail();
        rate_ = output_->getSampleRate();

        oboe::AudioStreamBuilder in;
        in.setDirection(oboe::Direction::Input)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(oboe::SharingMode::Exclusive)
            ->setInputPreset(oboe::InputPreset::VoicePerformance)
            ->setFormat(oboe::AudioFormat::Float)
            ->setFormatConversionAllowed(true)
            ->setChannelCount(1)
            ->setChannelConversionAllowed(true)
            ->setSampleRate(rate_)
            ->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium)
            ->setErrorCallback(this);
        if (inputDevice != 0) in.setDeviceId(inputDevice);
        if (in.openStream(input_) != oboe::Result::OK) return fail();

        // At least half a second: a slow output asks for much at once.
        voice_.assign(static_cast<size_t>(std::max(rate_ / 2, output_->getBufferCapacityInFrames())), 0.0f);
        settle_ = rate_ / 5;
        if (input_->requestStart() != oboe::Result::OK) return fail();
        if (output_->requestStart() != oboe::Result::OK) return fail();
        return true;
    }

    void stop() {
        std::lock_guard<std::mutex> lock(mutex_);
        close();
    }

    oboe::DataCallbackResult onAudioReady(oboe::AudioStream *stream, void *data, int32_t frames) override {
        auto *out = static_cast<float *>(data);
        const int32_t channels = stream->getChannelCount();
        oboe::AudioStream *in = input_.get();
        const float gain = gain_.load(std::memory_order_relaxed);
        const int phase = phase_.load(std::memory_order_acquire);
        float peak = 0.0f;
        int32_t done = 0;
        while (done < frames) {
            const int32_t part = std::min<int32_t>(frames - done, static_cast<int32_t>(voice_.size()));
            int32_t got = read(in, part, frames);
            std::fill(voice_.begin() + got, voice_.begin() + part, 0.0f);
            for (int32_t i = 0; i < part; ++i) {
                const float heard = voice_[i];
                peak = std::max(peak, std::fabs(heard));
                // Never louder than full, without a hard edge.
                float sound = std::tanh(heard * gain);
                if (phase == kListening) {
                    sound = 0.0f;
                    if (at_ < tones_.size()) {
                        sound = tones_[at_];
                        heard_[at_] = heard;
                        ++at_;
                    }
                }
                for (int32_t c = 0; c < channels; ++c) out[(done + i) * channels + c] = sound;
            }
            done += part;
        }
        if (phase == kListening && at_ >= tones_.size()) phase_.store(kHeard, std::memory_order_release);
        level_.store(std::max(peak, level_.load(std::memory_order_relaxed) * 0.9f), std::memory_order_relaxed);
        return oboe::DataCallbackResult::Continue;
    }

    void onErrorAfterClose(oboe::AudioStream *, oboe::Result) override { broken_ = true; }

    // Play `tones` once instead of the voice and keep what the microphone hears meanwhile.
    bool listen(std::vector<float> tones) {
        if (phase_.load(std::memory_order_acquire) == kListening) return false;
        tones_ = std::move(tones);
        heard_.assign(tones_.size(), 0.0f);
        at_ = 0;
        phase_.store(kListening, std::memory_order_release);
        return true;
    }
    bool heard(std::vector<float> &into) {
        if (phase_.load(std::memory_order_acquire) != kHeard) return false;
        into = heard_;
        phase_.store(kVoice, std::memory_order_release);
        return true;
    }

    void setGain(float gain) { gain_ = gain; }
    float level() const { return level_; }
    bool broken() const { return broken_; }
    int32_t rate() const { return rate_; }
    int32_t outputDevice() {
        std::lock_guard<std::mutex> lock(mutex_);
        return output_ ? output_->getDeviceId() : 0;
    }

private:
    static constexpr int kVoice = 0, kListening = 1, kHeard = 2;

    // Newest sound first: whatever piled up in the microphone would only make the voice late.
    int32_t read(oboe::AudioStream *in, int32_t want, int32_t callback) {
        if (!in) return 0;
        const auto waiting = in->getAvailableFrames();
        if (waiting) {
            const int32_t keep = settle_ > 0 ? 0 : std::max(callback, in->getFramesPerBurst()) + in->getFramesPerBurst();
            int32_t extra = waiting.value() - want - keep;
            while (extra > 0) {
                const auto dropped = in->read(voice_.data(), std::min<int32_t>(extra, static_cast<int32_t>(voice_.size())), 0);
                if (!dropped || dropped.value() <= 0) break;
                extra -= dropped.value();
            }
        }
        settle_ -= want;
        const auto got = in->read(voice_.data(), want, 0);
        return got ? std::max(0, got.value()) : 0;
    }

    bool fail() {
        close();
        return false;
    }
    void close() {
        if (output_) { output_->stop(); output_->close(); }
        if (input_) { input_->stop(); input_->close(); }
        output_.reset();
        input_.reset();
        phase_ = kVoice;
        level_ = 0.0f;
    }

    std::mutex mutex_;
    std::shared_ptr<oboe::AudioStream> output_, input_;
    std::vector<float> voice_, tones_, heard_;
    size_t at_ = 0;
    int32_t settle_ = 0;
    std::atomic<int32_t> rate_{48000};
    std::atomic<int> phase_{kVoice};
    std::atomic<float> gain_{0.0f}, level_{0.0f};
    std::atomic<bool> broken_{false};
};

/**
 * The phone's fastest microphone for the way to the TV. WebRTC brings its own microphone, which hands over
 * its sound late and, on many phones, several pieces at once; the TV then waits longer to be safe. So
 * every piece of 10 ms is filled from here instead, and `read` waits until it is complete: the pieces
 * leave one by one, as they are sung.
 */
class FastMic : public oboe::AudioStreamErrorCallback {
public:
    bool start(int32_t inputDevice, int32_t rate) {
        std::lock_guard<std::mutex> lock(mutex_);
        close();
        broken_ = false;
        oboe::AudioStreamBuilder in;
        in.setDirection(oboe::Direction::Input)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(oboe::SharingMode::Exclusive)
            ->setInputPreset(oboe::InputPreset::VoicePerformance)
            ->setFormat(oboe::AudioFormat::I16)
            ->setFormatConversionAllowed(true)
            ->setChannelCount(1)
            ->setChannelConversionAllowed(true)
            ->setSampleRate(rate)
            ->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium)
            ->setErrorCallback(this);
        if (inputDevice != 0) in.setDeviceId(inputDevice);
        if (in.openStream(input_) != oboe::Result::OK || input_->requestStart() != oboe::Result::OK) {
            close();
            return false;
        }
        rate_ = rate;
        settle_ = rate * 2 / 5;
        lowest_ = rate;
        since_ = 0;
        return true;
    }

    void stop() {
        std::lock_guard<std::mutex> lock(mutex_);
        close();
    }

    // Fills `into` with the next `want` samples. False: nothing came, the caller keeps its own sound.
    bool read(int16_t *into, int32_t want) {
        std::unique_lock<std::mutex> lock(mutex_, std::try_to_lock);
        if (!lock || !input_ || broken_) return false;
        const int32_t waiting = available();
        if (settle_ > 0) {
            // At first everything old is left out, so that WebRTC's own microphone runs ahead and never
            // has to be waited for afterwards.
            settle_ -= want;
            skip(waiting);
        } else {
            // What was never needed for two seconds only makes the voice late.
            lowest_ = std::min(lowest_, std::max(0, waiting - want));
            since_ += want;
            if (since_ >= 2 * rate_) {
                if (lowest_ > input_->getFramesPerBurst() + rate_ / 200) skip(lowest_ - input_->getFramesPerBurst());
                lowest_ = rate_;
                since_ = 0;
            }
        }
        const auto got = input_->read(into, want, 60 * oboe::kNanosPerMillisecond);
        if (!got || got.value() < want) {
            if (got && got.value() > 0) std::fill(into + got.value(), into + want, 0);
            ++missed_;
            if (!got || got.value() <= 0) {
                broken_ = true;
                return false;
            }
        }
        return true;
    }

    void onErrorAfterClose(oboe::AudioStream *, oboe::Result) override { broken_ = true; }
    bool broken() const { return broken_; }
    int32_t missed() const { return missed_; }
    // 2: the phone's most direct way, 1: fast, 0: ordinary.
    int32_t kind() {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!input_) return -1;
        if (input_->getPerformanceMode() != oboe::PerformanceMode::LowLatency) return 0;
        return input_->getSharingMode() == oboe::SharingMode::Exclusive ? 2 : 1;
    }

private:
    int32_t available() {
        const auto waiting = input_->getAvailableFrames();
        return waiting ? waiting.value() : 0;
    }
    void skip(int32_t frames) {
        int16_t old[480];
        while (frames > 0) {
            const auto got = input_->read(old, std::min(frames, 480), 0);
            if (!got || got.value() <= 0) return;
            frames -= got.value();
        }
    }
    void close() {
        if (input_) { input_->stop(); input_->close(); }
        input_.reset();
    }

    std::mutex mutex_;
    std::shared_ptr<oboe::AudioStream> input_;
    int32_t rate_ = 48000, settle_ = 0, lowest_ = 0, since_ = 0;
    std::atomic<int32_t> missed_{0};
    std::atomic<bool> broken_{false};
};

Engine engine;
FastMic fastMic;

}  // namespace

extern "C" {
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_TvMic_micStart(JNIEnv *, jclass, jint input, jint rate) { return fastMic.start(input, rate); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_TvMic_micStop(JNIEnv *, jclass) { fastMic.stop(); }
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_TvMic_micBroken(JNIEnv *, jclass) { return fastMic.broken(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_TvMic_micKind(JNIEnv *, jclass) { return fastMic.kind(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_TvMic_micMissed(JNIEnv *, jclass) { return fastMic.missed(); }
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_TvMic_micRead(JNIEnv *env, jclass, jobject into, jint frames) {
    auto *at = static_cast<int16_t *>(env->GetDirectBufferAddress(into));
    if (!at || env->GetDirectBufferCapacity(into) < static_cast<jlong>(frames) * 2) return false;
    return fastMic.read(at, frames);
}
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_LocalMic_nativeStart(JNIEnv *, jclass, jint input, jboolean fast) { return engine.start(input, fast); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_LocalMic_nativeStop(JNIEnv *, jclass) { engine.stop(); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_LocalMic_nativeGain(JNIEnv *, jclass, jfloat gain) { engine.setGain(gain); }
JNIEXPORT jfloat JNICALL Java_app_noraebang_trial_LocalMic_nativeLevel(JNIEnv *, jclass) { return engine.level(); }
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_LocalMic_nativeBroken(JNIEnv *, jclass) { return engine.broken(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_LocalMic_nativeRate(JNIEnv *, jclass) { return engine.rate(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_LocalMic_nativeOutputDevice(JNIEnv *, jclass) { return engine.outputDevice(); }
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_LocalMic_nativeListen(JNIEnv *env, jclass, jfloatArray tones) {
    std::vector<float> list(static_cast<size_t>(env->GetArrayLength(tones)));
    env->GetFloatArrayRegion(tones, 0, static_cast<jsize>(list.size()), list.data());
    return engine.listen(std::move(list));
}
JNIEXPORT jfloatArray JNICALL Java_app_noraebang_trial_LocalMic_nativeHeard(JNIEnv *env, jclass) {
    std::vector<float> list;
    if (!engine.heard(list)) return nullptr;
    jfloatArray result = env->NewFloatArray(static_cast<jsize>(list.size()));
    if (result) env->SetFloatArrayRegion(result, 0, static_cast<jsize>(list.size()), list.data());
    return result;
}
}

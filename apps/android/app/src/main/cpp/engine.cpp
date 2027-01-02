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

#include "effects.h"

namespace {

class Engine : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    // `usage` names the kind of sound (AAUDIO_USAGE_*): a car connection takes each kind another way.
    bool start(int32_t inputDevice, bool fast, int32_t usage, int32_t outputDevice) {
        stop();
        std::lock_guard<std::mutex> lock(mutex_);
        broken_ = false;
        oboe::AudioStreamBuilder out;
        out.setDirection(oboe::Direction::Output)
            ->setPerformanceMode(fast ? oboe::PerformanceMode::LowLatency : oboe::PerformanceMode::None)
            ->setSharingMode(fast ? oboe::SharingMode::Exclusive : oboe::SharingMode::Shared)
            ->setUsage(static_cast<oboe::Usage>(usage))
            ->setContentType(oboe::ContentType::Music)
            ->setFormat(oboe::AudioFormat::Float)
            ->setFormatConversionAllowed(true)
            ->setChannelCount(2)
            ->setChannelConversionAllowed(true)
            ->setDataCallback(this)
            ->setErrorCallback(this);
        if (outputDevice != 0) out.setDeviceId(outputDevice);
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
        effects_ = std::make_unique<effects::Effects>(rate_);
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
                float sound = std::tanh(effects_->next(heard * gain, chosen_));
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
    void setSound(int32_t echo, float ratio, bool robot) {
        chosen_.echo = echo;
        chosen_.ratio = ratio;
        chosen_.robot = robot;
    }
    int32_t inputDevice() {
        std::lock_guard<std::mutex> lock(mutex_);
        return input_ ? input_->getDeviceId() : 0;
    }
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
    std::unique_ptr<effects::Effects> effects_;
    effects::Chosen chosen_;
    size_t at_ = 0;
    int32_t settle_ = 0;
    std::atomic<int32_t> rate_{48000};
    std::atomic<int> phase_{kVoice};
    std::atomic<float> gain_{0.0f}, level_{0.0f};
    std::atomic<bool> broken_{false};
};

Engine engine;

}  // namespace

extern "C" {
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_LocalMic_nativeStart(JNIEnv *, jclass, jint input, jboolean fast, jint usage, jint output) { return engine.start(input, fast, usage, output); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_LocalMic_nativeStop(JNIEnv *, jclass) { engine.stop(); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_LocalMic_nativeGain(JNIEnv *, jclass, jfloat gain) { engine.setGain(gain); }
JNIEXPORT jfloat JNICALL Java_app_noraebang_trial_LocalMic_nativeLevel(JNIEnv *, jclass) { return engine.level(); }
JNIEXPORT jboolean JNICALL Java_app_noraebang_trial_LocalMic_nativeBroken(JNIEnv *, jclass) { return engine.broken(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_LocalMic_nativeRate(JNIEnv *, jclass) { return engine.rate(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_LocalMic_nativeOutputDevice(JNIEnv *, jclass) { return engine.outputDevice(); }
JNIEXPORT jint JNICALL Java_app_noraebang_trial_LocalMic_nativeInputDevice(JNIEnv *, jclass) { return engine.inputDevice(); }
JNIEXPORT void JNICALL Java_app_noraebang_trial_LocalMic_nativeSound(JNIEnv *, jclass, jint echo, jfloat ratio, jboolean robot) { engine.setSound(echo, ratio, robot); }
// For the tests: the same sound as Effects.java.
JNIEXPORT jfloatArray JNICALL Java_app_noraebang_trial_LocalMic_nativeThrough(JNIEnv *env, jclass, jfloatArray in, jint rate, jint echo, jfloat ratio, jboolean robot) {
    std::vector<float> list(static_cast<size_t>(env->GetArrayLength(in)));
    env->GetFloatArrayRegion(in, 0, static_cast<jsize>(list.size()), list.data());
    effects::Effects made(rate);
    effects::Chosen chosen;
    chosen.echo = echo;
    chosen.ratio = ratio;
    chosen.robot = robot;
    for (float &sample : list) sample = made.next(sample, chosen);
    jfloatArray result = env->NewFloatArray(static_cast<jsize>(list.size()));
    if (result) env->SetFloatArrayRegion(result, 0, static_cast<jsize>(list.size()), list.data());
    return result;
}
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

// SPDX-License-Identifier: Apache-2.0
// Browser implementation of the historical YSGP v3 envelope. See V3Envelope.java
// and YesSteveModel-Native modules/legacy/src/v3/codec. No filesystem or JNI.
#include <algorithm>
#include <array>
#include <bit>
#include <cstdint>
#include <cstring>
#include <random>
#include <span>
#include <emscripten/emscripten.h>
#define ZSTD_STATIC_LINKING_ONLY
#include <zstd.h>
#include "modified_city_hash.h"

namespace {
using Byte = std::uint8_t;
using Word = std::uint32_t;
using Hash = std::uint64_t;
using Block = std::array<Word,16>;
constexpr unsigned MiB = 1024*1024;
constexpr Hash FileSeed = 0x9E5599DB80C67C29ULL, MaskSeed = 0xD017CBBA7B5D3581ULL;
constexpr Hash Parameters = 0xA62B1A2C43842BC3ULL;
static_assert(std::endian::native == std::endian::little);

Hash hash(const Byte* data, unsigned size, Hash seed) {
    return ysm::legacy::v3::codec::ModifiedCityHash64WithSeed({data,size},seed);
}
template<class T> T load(const Byte* src) {
    T n;
    std::memcpy(&n,src,sizeof(T));
    return n;
}

void rounds(Block& s, Hash parameter) {
    auto quarter = [](Word& a,Word& b,Word& c,Word& d){
        a+=b; d=std::rotl(d^a,16);
        c+=d; b=std::rotl(b^c,12);
        a+=b; d=std::rotl(d^a,8);
        c+=d; b=std::rotl(b^c,7);
    };
    const int pairs=5*(1+parameter%3);
    for(int i=0;i<pairs;++i){
        for(int j=0;j<4;++j)quarter(s[j],s[j+4],s[j+8],s[j+12]);
        for(int j=0;j<4;++j)quarter(s[j],s[(j+1)%4+4],s[(j+2)%4+8],s[(j+3)%4+12]);
    }
}

void transform(Byte* data,unsigned length,const Byte* key,bool writing) {
    std::mt19937_64 generator(hash(key,56,MaskSeed));
    auto mask = [&]{
        for(unsigned pos=0;pos<length;){
            Hash word=generator();
            for(int i=0;i<8 && pos<length;++i,word>>=8)data[pos++]^=Byte(word);
        }
    };
    if(writing)mask();
    Hash params=hash(key,56,Parameters);
    Block state{0x61707865,0x3320646e,0x79622d32,0x6b206574};
    auto block=state;
    std::memcpy(block.data()+4,key,48);
    rounds(block,params);
    std::copy_n(block.data(),4,state.data()+4);
    std::copy_n(block.data()+12,4,state.data()+8);
    std::memcpy(state.data()+14,key+48,8);
    for(unsigned pos=0;pos<length;){
        unsigned start=pos,stop=std::min(length,pos+64*(64+unsigned(params&63)));
        auto feedback=[&]{ return hash(data+start,stop-start,Parameters); };
        Hash next=writing && stop<length?feedback():0;
        while(pos<stop){
            block=state;
            rounds(block,params);
            for(unsigned i=0;i<16 && pos<stop;i++){
                Word word=state[i]+block[i];
                for(int j=0;j<4 && pos<stop;j++,word>>=8)data[pos++]^=Byte(word);
            }
            if(++state[12]==0)++state[13];
        }
        if(stop==length)break;
        params=writing?next:feedback();
        for(unsigned i=4;i<16;++i)state[i]^=Word(params>>(32*(i&1)));
    }
    if(!writing)mask();
}

bool headers(Byte* data,unsigned size,bool writing){
    if(size<8 || load<Word>(data)!=0xFD2FB528)return false;
    const unsigned flags=data[4],single=(flags>>5)&1,f=flags>>6;
    const unsigned dict[]{0,1,2,4};
    unsigned pos=6-single+dict[flags&3]+(f?1u<<f:single);
    const unsigned end=size-(flags&4);
    while(pos+3<=end){
        Word raw=data[pos]|data[pos+1]<<8|data[pos+2]<<16;
        unsigned last,type,length;
        if(writing){
            last=raw&1; type=(raw>>1)&3; length=raw>>3;
            if(type==3)return false;
            raw=last<<7|(type==2?0:type==1?1:3)<<5|length>>16|((length^0xD4E9)&65535)<<8;
        }else{
            const unsigned tag=(raw>>5)&3;
            if(tag==2)return false;
            last=(raw>>7)&1; type=tag==0?2:tag==1?1:0;
            length=((raw&31)<<16)|((raw>>8)^0xD4E9);
            raw=last|type<<1|length<<3;
        }
        std::memcpy(data+pos,&raw,3);
        pos+=3+(type==1?1:length);
        if(last)return pos==end;
    }
    return false;
}
}

// On read the returned span contains exactly one standard Zstandard frame.
// On write the caller supplies the summary, salt and 56 random footer bytes.
extern "C" {
EMSCRIPTEN_KEEPALIVE int envelope(Byte* data,unsigned size,int writing){
    if(size<86 || size>66*MiB || std::memcmp(data,"\xef\xbb\xbfYSGP",7))return -1;
    const auto zero=static_cast<Byte*>(std::memchr(data+7,0,std::min(size-7,16*MiB+1)));
    if(!zero || zero+1>data+size-70 || load<Word>(zero+1)!=3)return -2;
    const auto key=data+size-64;
    auto payload=zero+5;
    if(!writing){
        if(hash(data,size-8,FileSeed)!=load<Hash>(key+56))return -3;
        transform(payload,key-payload,key,false);
    }
    // Original writers used the high six bits for padding.
    const unsigned salt=load<std::uint16_t>(payload)&0x03ffu;
    if(salt+2>=key-payload)return -4;
    const auto frame=payload+2+salt;
    if(!headers(frame,key-frame,writing))return -4;
    if(writing){
        transform(payload,key-payload,key,true);
        const auto checksum=hash(data,size-8,FileSeed);
        std::memcpy(key+56,&checksum,8);
    }
    return frame-data;
}
EMSCRIPTEN_KEEPALIVE int frameSize(const Byte* input,unsigned n){
    if(ZSTD_findFrameCompressedSize(input,n)!=n)return -1;
    auto size=ZSTD_getFrameContentSize(input,n);
    if(size==ZSTD_CONTENTSIZE_UNKNOWN)size=ZSTD_decompressBound(input,n);
    if(size==ZSTD_CONTENTSIZE_ERROR)return -1;
    return size>256*MiB?-2:int(size);
}
EMSCRIPTEN_KEEPALIVE int inflateFrame(const Byte* input,unsigned n,Byte* out,unsigned capacity){
    const auto length=ZSTD_decompress(out,capacity,input,n);
    return ZSTD_isError(length)?-1:int(length);
}
EMSCRIPTEN_KEEPALIVE int deflateBound(unsigned size){return ZSTD_compressBound(size);}
EMSCRIPTEN_KEEPALIVE int deflateFrame(const Byte* input,unsigned n,Byte* out,unsigned capacity){
    const auto length=ZSTD_compress(out,capacity,input,n,5);
    return ZSTD_isError(length)?-1:int(length);
}
}
